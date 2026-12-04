<?php
/**
 * helloasso-relay.php, 2026-11-18: the Edge Function `helloasso` reaches HelloAsso through here.
 *
 * WHY. HelloAsso's Cloudflare answers « Attention Required! » (403) to the data centres Supabase
 * runs in, so the function cannot call api.helloasso.com itself. This OVH host can.
 *
 * WHAT IT ACCEPTS. A POST carrying the shared secret in `X-Relay-Secret` and a JSON body:
 *   { "path": "/oauth2/token", "form": { ... } }          → POST form-encoded to HelloAsso
 *   { "path": "/v5/...", "bearer": "<HelloAsso token>" }  → GET with that bearer
 * Nothing else: no other host, no other path, no other verb. It answers HelloAsso's own status and
 * body. It writes nothing to disk and logs nothing.
 *
 * THE SECRET lives in helloasso-relay.secret.php next to this file, written by
 * `npm run relay-deploy` and never tracked: a PHP file that returns a string prints nothing when
 * fetched over HTTP.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function refuse(int $status, string $message): void {
  http_response_code($status);
  echo json_encode(['error' => $message]);
  exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') refuse(405, 'POST attendu.');

$secretFile = __DIR__ . '/helloasso-relay.secret.php';
$secret = is_file($secretFile) ? (string) (include $secretFile) : '';
$given = (string) ($_SERVER['HTTP_X_RELAY_SECRET'] ?? '');
if (strlen($secret) < 32 || !hash_equals($secret, $given)) refuse(401, 'Relais refusé.');

$asked = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($asked) || !is_string($asked['path'] ?? null)) refuse(400, 'Demande illisible.');
$path = $asked['path'];

$curl = curl_init();
if ($path === '/oauth2/token') {
  $form = $asked['form'] ?? null;
  if (!is_array($form)) refuse(400, 'Formulaire du jeton absent.');
  curl_setopt_array($curl, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => http_build_query($form),
    CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded', 'Accept: application/json'],
  ]);
} elseif (preg_match('#^/v5/[A-Za-z0-9/_.%-]+(\?[A-Za-z0-9_.%=&-]*)?$#', $path) === 1 && strpos($path, '..') === false) {
  $bearer = $asked['bearer'] ?? null;
  if (!is_string($bearer) || $bearer === '' || preg_match('/[\r\n]/', $bearer) === 1) refuse(400, 'Jeton HelloAsso absent.');
  curl_setopt_array($curl, [
    CURLOPT_HTTPGET => true,
    CURLOPT_HTTPHEADER => ['Accept: application/json', 'Authorization: Bearer ' . $bearer],
  ]);
} else {
  refuse(400, 'Chemin non relayé.');
}

curl_setopt_array($curl, [
  CURLOPT_URL => 'https://api.helloasso.com' . $path,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_FOLLOWLOCATION => false,
  CURLOPT_TIMEOUT => 50,
  // NO User-Agent on purpose: HelloAsso's firewall answers 400 « Your browser sent an invalid
  // request » to an unknown one like « AyaPlanning-relay/1.0 » (tested 2026-11-18).
]);
$body = curl_exec($curl);
if ($body === false) {
  $why = curl_error($curl);
  curl_close($curl);
  refuse(502, 'Le relais n’a pas joint HelloAsso : ' . $why);
}
$status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
curl_close($curl);

http_response_code($status);
echo $body;
