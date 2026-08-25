import { readInbound, readResults } from "@/lib/store";
import { InboxList } from "./inbox-list";

export const dynamic = "force-dynamic";

export default async function Page() {
  const [inbound, results] = await Promise.all([readInbound(), readResults()]);

  return (
    <main className="shell">
      <div className="brandbar">
        <span className="brandmark">N</span>
        <span>Northwind Advisors</span>
        <span aria-hidden style={{ opacity: 0.4 }}>·</span>
        <span>Operations</span>
      </div>

      <header className="masthead">
        <div>
          <h1>Inbound Triage</h1>
          <div className="lede">
            Shared inbox routing for {inbound.length} incoming messages.
          </div>
        </div>
      </header>

      <InboxList inbound={inbound} initialResults={results} />

      <p className="footnote">
        Synthetic data for a fictional firm. Nothing here touches real Arootah systems.
      </p>
    </main>
  );
}
