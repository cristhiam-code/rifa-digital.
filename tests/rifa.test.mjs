import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("la página pública tiene estructura HTML completa", () => {
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /<html lang="es">/i);
  assert.match(html, /<\/body>\s*<\/html>/i);
});

test("la reserva permanece cerrada hasta recibir autorización del servidor", () => {
  assert.match(html, /reservationsEnabled\s*=\s*data\.reservations_enabled\s*===\s*true/);
  assert.match(html, /if\s*\(!reservationsEnabled\)\s*\{/);
  assert.match(html, /Inscripciones cerradas temporalmente/);
});

test("la fecha límite visible usa las 10 p. m. de Colombia", () => {
  assert.match(html, /T22:00:00-05:00/);
  assert.match(html, /reservations_not_open/);
});

test("la reserva informa cuando el número ya fue tomado", () => {
  assert.match(html, /ticket_unavailable/);
  assert.match(html, /Ese número acaba de ser reservado/);
});

test("el cartón compartido exige los 100 números, sin repetidos ni estados inválidos", () => {
  assert.match(html, /tickets\.length!==100/);
  assert.match(html, /byNumber\.has\(number\)/);
  assert.match(html, /\["available","reserved","paid"\]\.includes\(ticket\.status\)/);
  assert.match(html, /byNumber\.size!==100/);
});

test("el panel comprueba que la sesión corresponda al correo administrador", () => {
  assert.match(html, /session\?\.user\?\.email\?\.toLowerCase\(\)===ADMIN_EMAIL/);
  assert.match(html, /data\.user\?\.email\?\.toLowerCase\(\)!==ADMIN_EMAIL/);
});

test("confirmar un pago exige importe válido, confirmación y sesión", () => {
  assert.match(html, /!Number\.isSafeInteger\(expectedAmount\).*expectedAmount<1/);
  assert.match(html, /showConfirmDialog\(\{title:"Confirmar pago recibido"/);
  assert.match(html, /if\(!session\).*La sesión expiró/);
  assert.match(html, /ADMIN_MARK_PAID_URL/);
});
