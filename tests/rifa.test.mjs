import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const winnerMigration = await readFile(new URL("../supabase/migrations/20261231190000_publish_verified_raffle_winner.sql", import.meta.url), "utf8");
const publicInfo = await readFile(new URL("../supabase/functions/raffle-public-info/index.ts", import.meta.url), "utf8");
const publishWinner = await readFile(new URL("../supabase/functions/raffle-admin-publish-winner/index.ts", import.meta.url), "utf8");

test("la página pública tiene estructura HTML completa", () => {
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /<html lang="es">/i);
  assert.match(html, /<\/body>\s*<\/html>/i);
});

test("las reservas permanecen cerradas si el servidor no las habilita", () => {
  assert.match(html, /reservationsEnabled\s*=\s*data\.reservations_enabled\s*===\s*true/);
  assert.match(html, /if\s*\(!reservationsEnabled\)\s*\{/);
  assert.match(html, /Inscripciones cerradas temporalmente/);
});

test("la fecha límite de reserva usa las 10 p. m. de Colombia", () => {
  assert.match(html, /T22:00:00-05:00/);
  assert.match(html, /reservations_not_open/);
});

test("el servidor comunica cuando uno o varios números dejaron de estar disponibles", () => {
  assert.match(html, /tickets_unavailable/);
  assert.match(html, /No se reservó ninguno/);
});

test("el cartón compartido valida los 100 números, duplicados y estados", () => {
  assert.match(html, /tickets\.length!==100/);
  assert.match(html, /byNumber\.has\(number\)/);
  assert.match(html, /\["available","reserved","paid"\]\.includes\(ticket\.status\)/);
  assert.match(html, /byNumber\.size!==100/);
});

test("el panel valida que la sesión corresponda al correo administrador", () => {
  assert.match(html, /session\?\.user\?\.email\?\.toLowerCase\(\)===ADMIN_EMAIL/);
  assert.match(html, /data\.user\?\.email\?\.toLowerCase\(\)!==ADMIN_EMAIL/);
});

test("confirmar una compra exige importe válido, confirmación y sesión", () => {
  assert.match(html, /Number\.isSafeInteger\(total\)/);
  assert.match(html, /total<1/);
  assert.match(html, /showConfirmDialog\(\{title:"Confirmar pago recibido"/);
  assert.match(html, /if\(!session\).*La sesión expiró/);
  assert.match(html, /body:JSON\.stringify\(\{order_id:orderId\}\)/);
  assert.match(html, /ADMIN_MARK_PAID_URL/);
});

test("los despliegues que no son producción usan exclusivamente Supabase TEST", () => {
  assert.match(html, /const IS_PRODUCTION = PRODUCTION_HOSTNAMES\.has\(location\.hostname\.toLowerCase\(\)\)/);
  assert.match(html, /\?\s*"https:\/\/ajdwwfojfmwcbcctkhgv\.supabase\.co"\s*:\s*"https:\/\/ohnmmvkcsaxycjgbnjuo\.supabase\.co"/);
  assert.match(html, /ENTORNO DE PRUEBAS · No realizar pagos ni transferencias/);
});

test("el ganador solo se publica después del sorteo y con pago confirmado", () => {
  assert.ok(winnerMigration.includes("America/Bogota"));
  assert.ok(winnerMigration.includes("t.status = 'paid'"));
  assert.ok(winnerMigration.includes("p.status = 'confirmed'"));
  assert.ok(winnerMigration.includes("p.confirmed_at is not null"));
  assert.ok(winnerMigration.includes("t.paid_at is not null"));
  assert.ok(winnerMigration.includes("raffle_winner_singleton_check"));
  assert.ok(winnerMigration.includes("security invoker"));
  assert.ok(winnerMigration.includes("ticket_number is not null"));
});

test("la publicación del ganador requiere autenticación administrativa", () => {
  assert.ok(publishWinner.includes("authData.user?.email?.toLowerCase() !== ADMIN_EMAIL"));
  assert.ok(publishWinner.includes('admin.rpc("admin_publish_raffle_winner"'));
  assert.ok(publishWinner.includes("official_result"));
});

test("la página pública recibe el ganador oficial sin exponer teléfono", () => {
  assert.ok(publicInfo.includes('.from("raffle_winner")'));
  assert.ok(publicInfo.includes("public_name"));
  assert.ok(!publicInfo.includes('.select("full_name,phone")'));
  assert.ok(publicInfo.includes("winner,"));
});

test("el nombre público del ganador se abrevia separando correctamente los espacios", () => {
  assert.ok(publicInfo.includes("split(/\\s+/)"));
});

test("el aviso del ganador es pequeño, temporal y aparece en ambas vistas", () => {
  assert.ok(html.includes('id="winnerToast"'));
  assert.ok(html.includes("setTimeout(hideWinnerToast,5000)"));
  assert.ok(html.includes("setInterval(checkWinnerAnnouncement,15000)"));
  assert.ok(html.includes("ADMIN_PUBLISH_WINNER_URL"));
  assert.ok(html.includes('payment_status==="confirmed"'));
  assert.ok(html.includes("showWinnerToast(data.winner"));
});
