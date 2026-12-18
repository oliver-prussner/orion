import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { PeerSetInputError, peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const sec: string[] = [];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
  // Made-up securities; real holdings never go in the repository.
  for (const t of ["AAA", "BBB", "CCC", "DDD"]) {
    const r = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) values ($1, $2, $3, 'stock', 'AUD') returning id`,
      [ex.rows[0]!.id, t, `${t} Test Ltd`],
    );
    sec.push(r.rows[0]!.id);
  }
});

describe("peer sets repository", () => {
  it("saves a company's peers with reasons, in order, and audits every row", async () => {
    const repo = peerSetsRepository(db, ALICE);
    expect(await repo.getForSecurity(sec[0]!)).toBeNull();
    await repo.savePeers(sec[0]!, {
      notes: "Single-mine gold producers",
      peers: [
        { securityId: sec[2]!, reason: " Same commodity, similar size " },
        { securityId: sec[1]!, reason: "Same region" },
      ],
    });
    const view = await repo.getForSecurity(sec[0]!);
    expect(view!.set.notes).toBe("Single-mine gold producers");
    expect(view!.peers.map((p) => [p.security.ticker, p.member.reason, p.exchangeCode])).toEqual([
      ["CCC", "Same commodity, similar size", "ASX"],
      ["BBB", "Same region", "ASX"],
    ]);
    const audit = await client.query<{ entity_type: string }>("select entity_type from audit_log where user_id = $1 and entity_type like 'peer%'", [ALICE]);
    expect(audit.rows.map((r) => r.entity_type).sort()).toEqual(["peer_set_members", "peer_set_members", "peer_sets"]);
  });

  it("replaces the peers and notes on a later save, keeping one set per company", async () => {
    const repo = peerSetsRepository(db, ALICE);
    await repo.savePeers(sec[0]!, { notes: "Narrowed", peers: [{ securityId: sec[3]!, reason: "Closest match" }] });
    const view = await repo.getForSecurity(sec[0]!);
    expect(view!.set.notes).toBe("Narrowed");
    expect(view!.peers.map((p) => p.security.ticker)).toEqual(["DDD"]);
    const sets = await client.query("select 1 from peer_sets where user_id = $1 and security_id = $2", [ALICE, sec[0]!]);
    expect(sets.rows).toHaveLength(1);
    await repo.savePeers(sec[0]!, { notes: null, peers: [] });
    expect((await repo.getForSecurity(sec[0]!))!.peers).toEqual([]);
  });

  it("refuses duplicates, the company itself, missing reasons and unknown companies", async () => {
    const repo = peerSetsRepository(db, ALICE);
    await expect(repo.savePeers(sec[1]!, { peers: [{ securityId: sec[2]!, reason: "a" }, { securityId: sec[2]!, reason: "b" }] })).rejects.toThrow(/more than once/);
    await expect(repo.savePeers(sec[1]!, { peers: [{ securityId: sec[1]!, reason: "a" }] })).rejects.toThrow(/its own peer/);
    await expect(repo.savePeers(sec[1]!, { peers: [{ securityId: sec[2]!, reason: "  " }] })).rejects.toThrow(PeerSetInputError);
    await expect(repo.savePeers(sec[1]!, { peers: [{ securityId: "00000000-0000-4000-8000-0000000000ff", reason: "a" }] })).rejects.toThrow(/security master/);
    expect(await repo.getForSecurity(sec[1]!)).toBeNull();
  });

  it("row-level security and the database trigger keep peer sets private and sane", async () => {
    await peerSetsRepository(db, ALICE).savePeers(sec[2]!, { peers: [{ securityId: sec[0]!, reason: "Private" }] });
    const set = await client.query<{ id: string }>("select id from peer_sets where user_id = $1 and security_id = $2", [ALICE, sec[2]!]);
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from peer_sets where id = $1", [set.rows[0]!.id]));
    expect(seen.rows).toHaveLength(0);
    expect(await peerSetsRepository(db, BOB).getForSecurity(sec[2]!)).toBeNull();
    await expect(
      client.query("insert into peer_set_members (user_id, peer_set_id, security_id, reason, position) values ($1, $2, $3, 'x', 5)", [BOB, set.rows[0]!.id, sec[1]!]),
    ).rejects.toThrow(/does not belong/);
    await expect(
      client.query("insert into peer_set_members (user_id, peer_set_id, security_id, reason, position) values ($1, $2, $3, 'x', 5)", [ALICE, set.rows[0]!.id, sec[2]!]),
    ).rejects.toThrow(/its own peer/);
  });
});
