import { useEffect, useState } from "react";
import { fetchAuthStatus, fetchContacts, loginUrl, type Contact } from "./api";

function App() {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetchAuthStatus()
      .then((status) => setLoggedIn(status.loggedIn))
      .catch(() => setLoggedIn(false));
  }, []);

  useEffect(() => {
    if (!loggedIn) return;
    setLoading(true);
    fetchContacts()
      .then(setContacts)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [loggedIn]);

  if (loggedIn === null) return <p>Loading...</p>;

  if (!loggedIn) {
    return (
      <div style={{ padding: 40 }}>
        <h1>Better Contacts</h1>
        <a href={loginUrl()}>Sign in with Microsoft</a>
      </div>
    );
  }

  return (
    <div style={{ padding: 40 }}>
      <h1>Contacts</h1>
      {loading && <p>Loading contacts...</p>}
      {error && <p style={{ color: "red" }}>{error}</p>}
      <table border={1} cellPadding={6} style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Company</th>
            <th>Job Title</th>
            <th>Email</th>
            <th>Phone</th>
          </tr>
        </thead>
        <tbody>
          {contacts.map((c) => (
            <tr key={c.id}>
              <td>{c.displayName}</td>
              <td>{c.companyName}</td>
              <td>{c.jobTitle}</td>
              <td>{c.emailAddresses.map((e) => e.address).join(", ")}</td>
              <td>{c.mobilePhone ?? c.businessPhones[0] ?? c.homePhones[0] ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default App;
