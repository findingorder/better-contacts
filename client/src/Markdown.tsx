import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { openWebAddress } from "./api";

/**
 * The Markdown an AI agent writes, shown as React elements: headings, paragraphs, lists, quotes, code blocks with a
 * copy button, tables, and inline bold, italics, code, and links. Never set as HTML, so a reply cannot add markup or
 * scripts to the page. Links open in the browser, and only https ones.
 */
export function Markdown({ text, renderBlock }: {
  text: string;
  /** Shows a fenced block of a kind the app knows, such as an image search; `undefined` shows it as code. */
  renderBlock?: (language: string, code: string) => ReactNode | undefined;
}) {
  return <div className="markdown">{blocks(text, renderBlock)}</div>;
}

type BlockRenderer = ((language: string, code: string) => ReactNode | undefined) | undefined;

function blocks(text: string, renderBlock?: BlockRenderer): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let index = 0;
  const key = () => out.length;
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) code.push(lines[index++]);
      index += 1;
      const custom = renderBlock?.(fence[2], code.join("\n"));
      out.push(custom !== undefined ? <div key={key()}>{custom}</div> : <CodeBlock key={key()} language={fence[2]} code={code.join("\n")} />);
      continue;
    }
    if (!line.trim()) { index += 1; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length + 2, 6);
      const Tag = `h${level}` as "h3" | "h4" | "h5" | "h6";
      out.push(<Tag key={key()}>{inline(heading[2])}</Tag>);
      index += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(<hr key={key()} />); index += 1; continue; }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) quoted.push(lines[index++].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key()}>{blocks(quoted.join("\n"), renderBlock)}</blockquote>);
      continue;
    }
    if (isTableRow(line) && index + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[index + 1])) {
      const header = cells(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index])) rows.push(cells(lines[index++]));
      out.push(<div className="markdown-table" key={key()}><table>
        <thead><tr>{header.map((cell, column) => <th key={column}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, column) => <td key={column}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table></div>);
      continue;
    }
    const listItem = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    if (listItem.test(line)) {
      const ordered = /\d/.test(listItem.exec(line)![2]);
      const items: string[] = [];
      while (index < lines.length) {
        const match = listItem.exec(lines[index]);
        if (match && /\d/.test(match[2]) === ordered && match[1].length < 2) { items.push(match[3]); index += 1; continue; }
        // An indented or wrapped line belongs to the item above it.
        if (lines[index].trim() && /^\s+/.test(lines[index]) && items.length > 0) { items[items.length - 1] += `\n${lines[index].trim()}`; index += 1; continue; }
        break;
      }
      const List = ordered ? "ol" : "ul";
      out.push(<List key={key()}>{items.map((item, itemIndex) => <li key={itemIndex}>{blocks(item)}</li>)}</List>);
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !/^(#{1,6}\s|\s*```|\s*~~~|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[index])) {
      paragraph.push(lines[index++]);
    }
    if (paragraph.length === 0) paragraph.push(lines[index++]);
    out.push(<p key={key()}>{paragraph.flatMap((part, partIndex) => partIndex === 0 ? inline(part) : [<br key={`br${partIndex}`} />, ...inline(part)])}</p>);
  }
  return out;
}

function isTableRow(line: string) {
  return /^\s*\|.*\|\s*$/.test(line);
}

function cells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

/** Inline code, links, bold, and italics, in that order of precedence. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`+)([^`]|[^`][\s\S]*?[^`])\1|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|(?<![\w])_([^_\s][^_]*)_(?![\w])|(https:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${at}`;
    if (match[2] !== undefined) out.push(<code key={key}>{match[2]}</code>);
    else if (match[3] !== undefined) out.push(<Link key={key} href={match[4]}>{inline(match[3])}</Link>);
    else if (match[5] !== undefined || match[6] !== undefined) out.push(<strong key={key}>{inline(match[5] ?? match[6])}</strong>);
    else if (match[7] !== undefined || match[8] !== undefined) out.push(<em key={key}>{inline(match[7] ?? match[8])}</em>);
    else if (match[9] !== undefined) out.push(<Link key={key} href={match[9]}>{match[9]}</Link>);
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  if (!/^https:\/\//i.test(href)) return <>{children}</>;
  return <a href={href} title={href} onClick={(event) => { event.preventDefault(); void openWebAddress(href); }}>{children}</a>;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  return <div className="markdown-code">
    <div className="markdown-code-bar"><span>{language}</span><CopyButton text={code} /></div>
    <pre><code>{code}</code></pre>
  </div>;
}

/** Copies text, and says so for a moment. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className="copy-button" title={copied ? "Copied" : label} aria-label={copied ? "Copied" : label} onClick={() => {
    void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); });
  }}>{copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}</button>;
}
