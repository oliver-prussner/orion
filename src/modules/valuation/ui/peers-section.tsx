import type { PeerSetView } from "@/core/db/repositories/peer-sets";
import { Section } from "@/lib/ui/kit";
import { peerLinesText } from "../services/peer-lines";
import { savePeersAction } from "./actions";
import { INPUT } from "./styles";

export function PeersSection({ securityId, exchangeCode, peerSet, error, compared = false }: { securityId: string; exchangeCode: string; peerSet: PeerSetView | null; error?: string; /** A saved comparison is shown above, with its own companies. */ compared?: boolean }) {
  const peers = peerSet?.peers ?? [];
  const text = peerLinesText(
    peers.map((p) => ({ exchange: p.exchangeCode, code: p.security.ticker, reason: p.member.reason })),
    exchangeCode,
  );
  return (
    <div id="peers" className="scroll-mt-4">
      <Section title={compared ? "Your own peers" : "Peers"}>
        {peers.length > 0 ? (
          <ul className="card divide-y divide-border px-4 text-[0.9375rem]">
            {peers.map((p) => (
              <li key={p.member.id} className="py-3 leading-snug">
                <span className="font-semibold">{p.security.name}</span> <span className="text-sm text-muted">{`${p.exchangeCode}:${p.security.ticker}`}</span>
                <span className="mt-0.5 block text-[0.84375rem] text-muted">{p.member.reason}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[0.9375rem] text-muted">{compared ? "Choose companies yourself to compare with those instead." : "No peers chosen yet. The comparison below values the company against these companies."}</p>
        )}
        {peerSet?.set.notes && <p className="mt-2.5 text-[0.9375rem]">{peerSet.set.notes}</p>}
        {error && (
          <p role="alert" className="mt-2.5 text-[0.9375rem] text-negative">
            {error}
          </p>
        )}
        <details open={(peers.length === 0 && !compared) || Boolean(error)} className="card mt-3 px-4 text-[0.9375rem]">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Edit peers</summary>
          <form action={savePeersAction} className="flex max-w-2xl flex-col gap-4 pt-1 pb-4">
            <input type="hidden" name="securityId" value={securityId} />
            <label className="flex flex-col gap-1 text-sm">
              Peers, one per line: code, then why it is a fair comparison
              <span className="text-xs text-muted">e.g. &quot;RIO Same commodity, similar size&quot; or &quot;NYSE:KO Global drinks peer&quot;. Up to 20.</span>
              <textarea name="peers" rows={5} defaultValue={text} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              How the peers were chosen (optional)
              <textarea name="notes" rows={2} maxLength={1000} defaultValue={peerSet?.set.notes ?? ""} className={INPUT} />
            </label>
            <button type="submit" className="btn-primary self-start">
              Save peers
            </button>
          </form>
        </details>
      </Section>
    </div>
  );
}
