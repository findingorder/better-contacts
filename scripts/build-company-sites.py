#!/usr/bin/env python3
"""Builds src-tauri/data/company-sites.tsv: the official website of every company Wikidata lists as currently traded
on a stock exchange, by name.

The app uses it to find a company's logo from just its name, before asking the AI model. Wikidata is CC0 (public
domain), so the data can be shipped with the app. Run it again from time to time to pick up new listings:

    python3 scripts/build-company-sites.py

Each domain is checked to resolve in DNS; those that do not are left out. The app normalizes names when it loads the
file (see company_logos.rs), so names are written as Wikidata has them, one line for the name and one per alias.
"""

import concurrent.futures
import json
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "BetterContactsDataBuild/1.0 (company website list for contact logos)"
OUTPUT = Path(__file__).resolve().parent.parent / "src-tauri" / "data" / "company-sites.tsv"

# Companies with a current listing (no end date) and an official website, with their name. Many entries now keep
# their name under "mul" (the same in every language) instead of "en", so both are read. Asked in two parts, names
# and aliases, because one query with both times out.
LISTED = """
  ?company p:P414 ?listing . ?listing ps:P414 ?exchange .
  FILTER NOT EXISTS { ?listing pq:P582 ?ended }
  FILTER NOT EXISTS { ?company wdt:P576 ?dissolved }
  ?company wdt:P856 ?site .
"""
NAMES_QUERY = "SELECT DISTINCT ?company ?site ?en ?mul WHERE {" + LISTED + """
  OPTIONAL { ?company rdfs:label ?en . FILTER(LANG(?en) = "en") }
  OPTIONAL { ?company rdfs:label ?mul . FILTER(LANG(?mul) = "mul") }
}"""
ALIASES_QUERY = "SELECT DISTINCT ?company ?alias WHERE {" + LISTED + """
  ?company skos:altLabel ?alias . FILTER(LANG(?alias) = "en" || LANG(?alias) = "mul")
}"""

# Sites that host many companies' pages, so their domain is not a company's own.
SHARED_HOSTS = {"facebook.com", "linkedin.com", "twitter.com", "x.com", "instagram.com", "youtube.com", "wikipedia.org",
                "sites.google.com", "blogspot.com", "wordpress.com", "github.io", "bloomberg.com", "reuters.com"}


def run_query(query):
    data = urllib.parse.urlencode({"query": query, "format": "json"}).encode()
    request = urllib.request.Request(ENDPOINT, data=data, headers={"User-Agent": USER_AGENT, "Accept": "application/sparql-results+json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                return json.load(response)["results"]["bindings"]
        except urllib.error.HTTPError as error:
            # The public endpoint is busy at times; it asks for patience rather than a fast retry.
            if attempt == 3 or error.code not in (429, 500, 502, 503, 504):
                raise
            time.sleep(20 * (attempt + 1))


def domain_of(site):
    try:
        host = urllib.parse.urlsplit(site.strip()).hostname or ""
    except ValueError:
        return None
    host = host.lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]
    if "." not in host or host.replace(".", "").isdigit():
        return None
    if host in SHARED_HOSTS or any(host.endswith("." + shared) for shared in SHARED_HOSTS):
        return None
    return host


def resolves(domain):
    try:
        socket.getaddrinfo(domain, 443, type=socket.SOCK_STREAM)
        return True
    except OSError:
        return False


def main():
    started = time.time()
    rows = run_query(NAMES_QUERY)
    aliases_by_company = {}
    for row in run_query(ALIASES_QUERY):
        aliases_by_company.setdefault(row["company"]["value"], set()).add(row["alias"]["value"].strip())
    print(f"{len(rows)} rows and {sum(map(len, aliases_by_company.values()))} aliases from Wikidata in {time.time() - started:.0f}s", file=sys.stderr)

    # One website per company. A company may list several (one per country); a .com, then a generic top-level
    # domain, then the shortest, is usually its main site.
    def preference(domain):
        top = domain.rsplit(".", 1)[-1]
        return (top != "com", len(top) == 2, len(domain), domain)

    companies = {}
    for row in rows:
        domain = domain_of(row["site"]["value"])
        if not domain:
            continue
        key = row["company"]["value"]
        main_names = {row[language]["value"].strip() for language in ("en", "mul") if language in row}
        if not main_names:
            continue
        # Ticker-like aliases ("MSFT") only cause wrong matches; a company's own name stays even when short ("SAP").
        names = main_names | {alias for alias in aliases_by_company.get(key, ())
                              if alias and not (alias.isupper() and len(alias) <= 5)}
        current = companies.get(key)
        if current is None or preference(domain) < preference(current[0]):
            companies[key] = (domain, names | (current[1] if current else set()))
        else:
            current[1].update(names)

    domains = sorted({domain for domain, _ in companies.values()})
    with concurrent.futures.ThreadPoolExecutor(max_workers=32) as pool:
        working = {domain for domain, ok in zip(domains, pool.map(resolves, domains)) if ok}
    print(f"{len(working)} of {len(domains)} domains resolve", file=sys.stderr)

    lines = set()
    for domain, names in companies.values():
        if domain not in working:
            continue
        for name in names:
            if 2 <= len(name) <= 120 and "\t" not in name:
                lines.add(f"{name}\t{domain}")

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8") as file:
        file.write("# Official websites of publicly traded companies, by name. From Wikidata (CC0), built by\n")
        file.write(f"# scripts/build-company-sites.py on {time.strftime('%Y-%m-%d')}. Name<TAB>domain; aliases have lines of their own.\n")
        for line in sorted(lines, key=str.lower):
            file.write(line + "\n")
    print(f"Wrote {len(lines)} names for {len(working)} sites to {OUTPUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
