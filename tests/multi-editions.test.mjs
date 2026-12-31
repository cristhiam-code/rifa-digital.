import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const migration = await read("supabase/migrations/20261231110000_introduce_raffle_editions.sql");
const operations = await read("supabase/migrations/20261231120000_scope_raffle_operations_to_edition.sql");
const atomic = await read("supabase/migrations/20261231130000_make_edition_creation_and_winner_publication_atomic.sql");
const paidFix = await read("supabase/migrations/20261231150000_fix_paid_order_rpc_ambiguity.sql");
const winnerFix = await read("supabase/migrations/20261231160000_fix_winner_publication_rpc_ambiguity.sql");
const createEdge = await read("supabase/functions/raffle-admin-editions/index.ts");
const winnerEdge = await read("supabase/functions/raffle-admin-publish-winner/index.ts");
const publicInfo = await read("supabase/functions/raffle-public-info/index.ts");
const reserveEdge = await read("supabase/functions/raffle-public-reserve/index.ts");
const adminList = await read("supabase/functions/raffle-admin-list/index.ts");
const html = await read("index.html");

test("la migración conserva la rifa existente como Edición 1 y asigna sus registros", () => {
  assert.match(migration, /'Edición 1'/);
  assert.match(migration, /where singleton = true/);
  for (const table of ["raffle_participants", "raffle_tickets", "raffle_ticket_payments", "raffle_release_log", "raffle_winner"]) {
    assert.match(migration, new RegExp("update public\." + table + " set edition_id"));
    assert.match(migration, new RegExp("alter table public\." + table + " alter column edition_id set not null"));
  }
});

test("cada edición tiene inventario independiente 00–99 y solo una puede estar activa", () => {
  assert.match(migration, /raffle_editions_one_active_idx[\s\S]*where status = 'active'/);
  assert.match(atomic, /generate_series\(0,99\)/);
  assert.match(migration, /primary key \(edition_id, number\)/);
  assert.match(migration, /unique \(edition_id, ticket_number\)/);
});

test("las operaciones de reserva, pago y liberación filtran por edición", () => {
  assert.match(operations, /where edition_id = p_edition_id and number = any\(p_numbers\)/);
  assert.match(operations, /where edition_id=v_edition_id and participant_id=v_participant_id/);
  assert.match(operations, /where edition_id=v_edition_id and number=any\(v_numbers\)/);
  assert.match(reserveEdge, /p_edition_id:edition\.id/);
});

test("crear edición e inventario es una sola transacción RPC", () => {
  assert.match(atomic, /function public\.admin_create_raffle_edition/);
  assert.match(atomic, /insert into public\.raffle_editions/);
  assert.match(atomic, /insert into public\.raffle_tickets/);
  assert.match(atomic, /case when v_base\.legal_status='verified' then 'verified' else 'pending_verification' end/);
  assert.match(createEdge, /rpc\("admin_create_raffle_edition"/);
  assert.doesNotMatch(createEdge, /from\("raffle_tickets"\)\.insert/);
});

test("publicar el resultado y cerrar ventas es una sola transacción", () => {
  assert.match(atomic, /function public\.admin_publish_raffle_winner/);
  assert.match(atomic, /insert into public\.raffle_winner/);
  assert.match(atomic, /set sales_enabled=false/);
  assert.match(winnerEdge, /rpc\("admin_publish_raffle_winner"/);
  assert.doesNotMatch(winnerEdge, /winner_published_but_sales_close_failed/);
});

test("el resultado solo reconoce un número pagado y con pago confirmado", () => {
  assert.match(atomic, /t\.status='paid'/);
  assert.match(atomic, /p\.status='confirmed'/);
  assert.match(atomic, /p\.confirmed_at is not null/);
  assert.match(atomic, /no_winner boolean/);
});

test("la página pública y las reservas consultan únicamente la edición activa", () => {
  assert.match(publicInfo, /eq\("status","active"\)/);
  assert.match(publicInfo, /eq\("edition_id",edition\.id\)/);
  assert.match(reserveEdge, /eq\("status","active"\)/);
});

test("RPC de pago y publicación califican columnas ambiguas de sus RETURNS TABLE", () => {
  assert.match(paidFix, /where rp\.order_id = p_order_id/);
  assert.match(winnerFix, /where rp\.edition_id = p_edition_id and rp\.id = v_ticket\.participant_id/);
  assert.match(paidFix, /revoke all on function public\.admin_mark_order_paid/);
  assert.match(winnerFix, /revoke all on function public\.admin_publish_raffle_winner/);
});

test("el panel puede consultar participantes y pagos de una edición cerrada en modo lectura", () => {
  assert.match(adminList, /searchParams\.get\("edition_id"\)/);
  assert.match(adminList, /requestedEditionId\?editionQuery\.eq\("id",requestedEditionId\):editionQuery\.eq\("status","active"\)/);
  assert.match(adminList, /status:edition\.status/);
  assert.match(adminList, /winner:winner\|\|null/);
  assert.match(html, /Ver historial/);
  assert.match(html, /loadAdminParticipants\(edition\.id\)/);
  assert.match(html, /adminSelectedEdition\.status==="closed"/);
  assert.match(html, /adminSelectedEdition\.status==="active"&&group\.length/);
});
