/**
 * Screenshots of the tool, taken by the installed Chrome driven headless, on the fixture path.
 *
 *   npm run shots                         every tab, into app/shots/
 *   npm run shots -- artistes grille      only those steps
 *   APP_URL=http://localhost:5173/ npm run shots
 *
 * WHY THIS EXISTS. The screens are asserted by `screens.test.tsx` through static markup, which
 * says what is on the page and nothing about how it looks: a textarea 260 px wide, a summary
 * that does not line up, a fold that swallows its content are all invisible to it. This drives
 * the real browser through the real app and leaves PNGs a person (or Claude) can look at, in
 * both colour schemes. Nothing here is a test: it takes pictures, it asserts nothing.
 *
 * WHICH PLAN. The `balanced+phases` fixture (`npm run fixture -- --all` in tools/ writes it):
 * the balanced scenario with the montage, the démontage, the catering, twenty orgas and a full
 * artist's fiche switched on, so every screen has something to show. See `withPhases` in
 * tools/src/plan-fixtures.ts.
 *
 * HOW IT RUNS. It starts its own Vite dev server with the Supabase variables emptied, so the
 * app opens on the generated fixtures rather than on the real base and needs no login; it
 * closes it when done. `puppeteer-core` drives the Chrome already on the machine (see CHROME
 * below), so nothing is downloaded. Steps click through the tabs the way a régisseur would.
 */

const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const PORT = 5181;
const URL = process.env.APP_URL || `http://localhost:${PORT}/`;
const OUT = path.join(__dirname, '..', 'shots');
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The dev server, unless APP_URL points at one already running. */
async function startServer() {
  if (process.env.APP_URL) return null;
  const child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(PORT), '--strictPort'],
    {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
      stdio: 'ignore',
      shell: process.platform === 'win32',
    },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const res = await fetch(URL);
      if (res.ok) return child;
    } catch {
      // not up yet
    }
  }
  child.kill();
  throw new Error(`le serveur de développement ne répond pas sur ${URL}`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const steps = process.argv.slice(2);
  const want = (s) => steps.length === 0 || steps.includes(s);
  const server = await startServer();

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-first-run', '--disable-gpu'],
    defaultViewport: { width: 1600, height: 1000 },
  });
  const problems = [];

  try {
    for (const scheme of ['dark', 'light']) {
      // A context of its own per scheme: the fixture store saves to localStorage, and the
      // clicks of the first pass must not be the starting point of the second.
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      page.on('console', (m) => {
        if (['error', 'warning'].includes(m.type()) && !/404/.test(m.text())) {
          problems.push(`${scheme} console ${m.type()}: ${m.text()}`);
        }
      });
      page.on('pageerror', (e) => problems.push(`${scheme} pageerror: ${e.message}`));
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await page.goto(URL, { waitUntil: 'networkidle0' });

      const shot = async (name) => page.screenshot({ path: `${OUT}/${scheme}-${name}.png` });
      const tall = async (name) => {
        await page.setViewport({ width: 1600, height: 2600 });
        await sleep(300);
        await shot(name);
        await page.setViewport({ width: 1600, height: 1000 });
      };
      const clickButton = async (pattern) => {
        const handle = await page.evaluateHandle(
          (source) => {
            const re = new RegExp(source);
            return [...document.querySelectorAll('button')].find((b) => re.test((b.textContent || '').trim())) || null;
          },
          pattern.source,
        );
        const el = handle.asElement();
        if (!el) throw new Error(`bouton introuvable: ${pattern}`);
        await el.click();
        await sleep(400);
      };
      // Since 2026-09-16 the screens sit in groups: open the group, then its sub-tab when it has some.
      const GROUP_OF = {
        Billetterie: 'Logistique', 'Vêtements': 'Logistique', 'Types de personnes': 'Suivi', Ventes: 'Suivi',
        Grille: 'Planning', 'Remplissage Auto': 'Planning', Personnes: 'Personnes',
        Artistes: 'Logistique', Catering: 'Logistique', Magasin: 'Logistique', 'Équipes': 'Logistique', 'Activités annexes': 'Logistique',
        Mails: 'Personnes', 'Invités': 'Personnes', 'Accueil spécifique': 'Personnes', 'Tableau de bord': 'Suivi', Historique: 'Suivi', 'Réglages': 'Réglages', 'Suivi et Mails': 'Réglages', Contreparties: 'Réglages', 'Montage / Démontage': 'Réglages', Import: 'Réglages', Export: 'Réglages',
      };
      const tab = async (label) => {
        const group = GROUP_OF[label];
        if (!group) return clickButton(new RegExp(`^${label}`));
        await page.evaluate((name) => {
          [...document.querySelectorAll('.topbar .tabs .tab')].find((b) => (b.textContent || '').trim().startsWith(name))?.click();
        }, group);
        await sleep(300);
        await page.evaluate((name) => {
          [...document.querySelectorAll('.subtabs .tab')].find((b) => (b.textContent || '').trim().startsWith(name))?.click();
        }, label);
        await sleep(400);
      };

      await shot('00-picker');
      await clickButton(/^Équilibré [(]montage/);
      await sleep(1200);
      await shot('01-grille');

      // Les succès (2026-11-24): a dev-only « ?apercu-succes= » shows one on the fixture, shot when
      // asked. Then any celebration is dismissed as soon as it shows (the fixture may reach a
      // milestone), on this page and the next, so it never covers a real click.
      if (want('succes')) {
        await page.goto(URL + '?apercu-succes=j-7', { waitUntil: 'networkidle0' });
        await clickButton(/^Équilibré [(]montage/);
        const card = await page.waitForSelector('.success-card', { timeout: 8000 }).catch(() => null);
        if (!card) throw new Error('L’aperçu du succès ne s’affiche pas');
        await sleep(2600);
        await shot('s01-succes');
        await sleep(3000);
        await shot('s02-succes-bulles');
        await page.evaluate(() => document.querySelector('.success-btn')?.click());
        await sleep(450);
        await shot('s03-succes-sortie');
        await sleep(900);
        if (await page.$('.success-overlay')) throw new Error('Le bouton ne ferme pas le succès');
        await page.goto(URL, { waitUntil: 'networkidle0' });
        await clickButton(/^Équilibré [(]montage/);
        await sleep(1200);
      }
      const dismissSuccesses = () => {
        const off = () => document.querySelector('.success-overlay:not(.is-leaving) .success-btn')?.click();
        new MutationObserver(off).observe(document, { childList: true, subtree: true });
        off();
      };
      await page.evaluateOnNewDocument(dismissSuccesses);
      await page.evaluate(dismissSuccesses);

      // Since 2026-11-02 « Tout » only: the buttons frame, the pane chooses its moment, the view comes back.
      if (want('montage')) {
        await clickButton(/^Montage$/);
        await sleep(800);
        await shot('30-montage-cadre');
        await page.evaluate(() => [...document.querySelectorAll('.pool-moment-option')].find((b) => /Montage/.test(b.textContent || ''))?.click());
        await sleep(500);
        await shot('31-montage-disponibles');
        // The day buttons under the moment's (2026-11-10): the second day framed.
        await page.evaluate(() => document.querySelectorAll('.phase-days button')[1]?.click());
        await sleep(800);
        await shot('32-montage-jour');
        // The exploit under 24 h (2026-11-10): one button per preferred tranche, and the événements
        // lane only as tall as what is on screen.
        const laneH = () => page.evaluate(() => document.querySelector('.is-events-track')?.getBoundingClientRect().height ?? null);
        console.log('lane montage jour', await laneH());
        await clickButton(/^Exploit$/);
        await sleep(800);
        console.log('exploit buttons', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.phase-days button')].map((b) => [b.textContent, b.title]))));
        console.log('lane exploit', await laneH());
        console.log('phases open after Exploit', await page.evaluate(() => document.querySelector('.phases-together .phase-fold-toggle, .phase-fold-toggle[aria-expanded]:not(.is-events *)') ? [...document.querySelectorAll('.phase-fold-toggle')].map((b) => b.textContent.trim() + ':' + b.getAttribute('aria-expanded')) : null));
        await shot('33-exploit-tranches');
        await clickButton(/^Démontage$/);
        await sleep(800);
        await shot('35-demontage-cadre');
        await clickButton(/^Tout$/);
        await sleep(800);
        await shot('36-tout-cadre');
        await clickButton(/^Exploit$/);
        await sleep(500);
        await page.evaluate(() => { const el = document.querySelector('.grid-scroll'); if (el) { el.scrollTop = 400; el.scrollLeft += 300; } });
        await sleep(700);
        await shot('37-avant-onglet');
        await tab('Personnes');
        await tab('Grille');
        await sleep(800);
        await shot('38-retour-meme-vue');
        await page.evaluate(() => [...document.querySelectorAll('.pool-moment-option')].find((b) => /Exploit/.test(b.textContent || ''))?.click());
        await sleep(300);
      }

      // 2026-10-25: the solver's tab, its three scopes, and a run over all three.
      if (want('remplissage')) {
        await tab('Remplissage Auto');
        await shot('40-remplissage');
        await page.evaluate(() => document.querySelector('.autofill-toolbar .btn.is-primary')?.click());
        await sleep(6000);
        await tall('41-remplissage-propositions');
      }

      if (want('artistes')) {
        await tab('Artistes');
        await shot('10-artistes-folded');
        await page.evaluate(() => document.querySelector('.artist-toggle')?.click());
        await sleep(300);
        await clickButton(/^Ajouter une personne$/);
        await clickButton(/^Ajouter une personne$/);
        await clickButton(/^Ajouter un trajet$/);
        // Tick the balances on if they are off; never off, the fixture draws them on the montage.
        const soundcheck = await page.$('input[name^="artist-sc-"]:not(:checked)');
        if (soundcheck) await soundcheck.click();
        await sleep(300);
        await tall('11-artistes-fiche');
      }
      // 2026-10-28: a repère picked on the grid, its name and colour in the pane.
      if (want('reperes')) {
        await tab('Grille');
        await page.evaluate(() => [...document.querySelectorAll('.ruler .marker-band')].find((b) => /Pause/.test(b.textContent || ''))?.click());
        await sleep(400);
        await shot('22-grille-repere');
        // 2026-11-02: an act clicked on the ruler, its fiche in the pane, then in mode édition.
        await page.evaluate(() => document.querySelector('.ruler .artist-band.is-set')?.click());
        await sleep(400);
        await shot('22b-grille-artiste');
        await page.evaluate(() => document.querySelector('.panel.is-info .fiche-head .btn-emoji')?.click());
        await sleep(300);
        await tall('22c-grille-artiste-edition');
        await page.evaluate(() => document.querySelector('.panel.is-info .panel-tab.is-close')?.click());
        await sleep(200);
      }

      if (want('grille')) {
        await tab('Grille');
        // The filters fold behind one button since 2026-10-26: open them, pick a pole and a who.
        await page.evaluate(() => document.querySelector('.pool-filter-toggle[aria-expanded="false"]')?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.pool-filter-chip')].find((b) => b.textContent === 'Bénévoles')?.click());
        await page.select('select[aria-label="Filtrer par pôle demandé"]', await page.evaluate(() => document.querySelector('select[aria-label="Filtrer par pôle demandé"]').options[2].value));
        await sleep(400);
        await shot('20-grille-pole-filter');
        // Folded, the count stays on the button.
        await page.evaluate(() => document.querySelector('.pool-filter-toggle')?.click());
        await sleep(300);
        await shot('20b-grille-filtres-replies');
        // A place to fill, then its best candidates.
        await page.evaluate(() => document.querySelector('.box.is-empty')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(300);
        await clickButton(/^Meilleurs candidats$/);
        await sleep(500);
        await shot('20c-grille-meilleurs-candidats');
        await page.evaluate(() => document.querySelector('.pool-filter-chip + .btn, .pool-filterbar-line .btn[aria-label="Retirer tous les filtres"]')?.click());
        await sleep(300);
        // The info pane folded, then unfolded again so the later shots keep it open.
        await page.evaluate(() => document.querySelector('[aria-label="Replier le volet Info sélection"]')?.click());
        await sleep(400);
        await shot('21-grille-info-repliee');
        await page.evaluate(() => document.querySelector('.panel-unfold')?.click());
        await sleep(300);
      }
      if (want('sauts')) {
        // 2026-11-02: the corner's pole squares, and the slider zooming around the middle.
        await tab('Grille');
        await sleep(300);
        await shot('20d-grille-sauts-poles');
        await page.evaluate(() => document.querySelectorAll('.pole-jump')[3]?.click());
        await sleep(500);
        await shot('20e-grille-saut-pole-4');
        const centre = () =>
          page.evaluate(() => {
            const el = document.querySelector('.grid-scroll');
            const inner = document.querySelector('.grid-inner');
            const hours = parseFloat(getComputedStyle(inner).width) - 190;
            const range = document.querySelector('.zoom-range');
            return { mid: (el.scrollLeft + (el.clientWidth - 190) / 2) / hours, pos: range.value };
          });
        const before = await centre();
        await page.evaluate(() => {
          const range = document.querySelector('.zoom-range');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(range, String(Math.min(1000, Number(range.value) + 150)));
          range.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await sleep(400);
        const after = await centre();
        console.log(`slider zoom: middle of the view at ${(before.mid * 100).toFixed(1)} % then ${(after.mid * 100).toFixed(1)} % of the axis (slider ${before.pos} -> ${after.pos})`);
        await shot('20f-grille-zoom-curseur');
      }
      if (want('retour')) {
        // 2026-11-02: two boxes picked, then « ← » and Alt+← back through them.
        await tab('Grille');
        const name = () => page.evaluate(() => document.querySelector('.panel.is-info .panel-body h2')?.textContent?.trim());
        const pick = (n) =>
          page.evaluate((i) => {
            const all = [...document.querySelectorAll('.shift .box[data-volunteer], .shift .box[draggable="true"]:not(.is-orga-box)')].filter((b) => b.querySelector('.box-name'));
            all[i]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          }, n);
        await pick(0);
        await sleep(200);
        const first = await name();
        await pick(7);
        await sleep(200);
        const second = await name();
        const label = await page.evaluate(() => document.querySelector('.panel-tab.is-back')?.textContent ?? '(pas de bouton)');
        await shot('20i-grille-retour');
        await page.click('.panel-tab.is-back').catch(() => {});
        await sleep(300);
        const back = await name();
        await pick(12);
        await sleep(200);
        await page.keyboard.down('Alt');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.up('Alt');
        await sleep(300);
        console.log(`retour: « ${first} » puis « ${second} », bouton « ${label} », après « ← » « ${back} », après un 3e et Alt+← « ${await name()} »`);
      }
      if (want('prolonger')) {
        // 2026-11-02: a place added to every créneau (the fixture is full), then the green « + ».
        await tab('Grille');
        await page.click('.btn-emoji.is-framed');
        await sleep(300);
        const adds = await page.evaluate(() => document.querySelectorAll('.shift .box.is-add:not(.is-remove)').length);
        for (let i = 0; i < Math.min(adds, 30); i++) {
          await page.evaluate((n) => document.querySelectorAll('.shift .box.is-add:not(.is-remove)')[n]?.dispatchEvent(new MouseEvent('click', { bubbles: true })), i);
          await sleep(60);
        }
        await page.click('.btn-emoji.is-framed');
        await sleep(500);
        const count = await page.evaluate(() => document.querySelectorAll('.box-extend').length);
        console.log(`prolonger: ${count} bouton(s) « + » sur la grille`);
        await page.evaluate(() => document.querySelector('.box-extend')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        await shot('20g-grille-prolonger');
        const placed = await page.evaluate(() => {
          const b = document.querySelector('.box-extend');
          b?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          return b?.getAttribute('title');
        });
        await sleep(500);
        console.log(`prolonger: clic sur « ${placed} », ${await page.evaluate(() => document.querySelectorAll('.box-extend').length)} restant(s)`);
        await shot('20h-grille-prolonge');
      }
      if (want('cadenas')) {
        // 2026-10-29: no padlock out of mode édition; a full créneau selected by its border, the
        // pane's « Verrouiller toutes les cases du créneau »; then zoomed out, the marks go
        // before the names are cut.
        await tab('Grille');
        const edge = await page.evaluate(() => {
          const shift = [...document.querySelectorAll('.shift')].find((s) => !s.querySelector('.box.is-empty'));
          shift?.scrollIntoView({ block: 'center', inline: 'center' });
          const r = shift?.getBoundingClientRect();
          return r ? { x: r.x + r.width / 2, y: r.y + 1 } : null;
        });
        if (edge) await page.mouse.click(edge.x, edge.y);
        await sleep(400);
        await shot('80-cadenas-creneau-plein');
        await clickButton(/Verrouiller toutes les cases du créneau$/);
        await shot('80b-cadenas-verrouille');
        await page.keyboard.down('Control');
        await page.keyboard.press('z');
        await page.keyboard.up('Control');
        await sleep(300);
        await page.evaluate(() => {
          const range = document.querySelector('input[aria-label="Zoom de la grille"]');
          if (!range) return;
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          set.call(range, String(Number(range.min) + (Number(range.max) - Number(range.min)) * 0.12));
          range.dispatchEvent(new Event('input', { bubbles: true }));
          range.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await sleep(500);
        await shot('80c-cadenas-dezoom');
      }
      if (want('fiche-grille')) {
        // The bénévole fiche beside the grid, one line per fact (2026-10-25): a placed person,
        // then somebody of the pool, then a copy of a lane drawn as an empty pole is (40 px
        // floor, no créneau) to see that its label is no longer cut. The copy is removed after.
        await tab('Grille');
        await page.evaluate(() => document.querySelector('.box:not(.is-orga-box):not(.is-empty)')?.click());
        await sleep(400);
        await tall('29-grille-fiche-benevole');
        await page.evaluate(() => document.querySelector('.pool-item')?.click());
        await sleep(400);
        await tall('29b-grille-fiche-disponible');
        await page.evaluate(() => {
          const block = document.querySelectorAll('.lane-block')[1];
          const copy = block.cloneNode(true);
          copy.id = 'shot-empty-lane';
          const lane = copy.querySelector('.lane');
          lane.querySelectorAll('.shift').forEach((s) => s.remove());
          lane.style.height = '';
          lane.style.minHeight = '40px';
          block.after(copy);
          copy.scrollIntoView({ block: 'center' });
        });
        await sleep(300);
        await shot('29c-grille-pole-vide');
        await page.evaluate(() => document.getElementById('shot-empty-lane')?.remove());
        await page.evaluate(() => document.querySelector('.grid-scroll')?.click());
        await sleep(300);
      }
      // 2026-11-02: a Staff on créneaux in a row of one pole, one box; then picked.
      if (want('staffrun')) {
        await tab('Grille');
        const found = await page.evaluate(() => {
          const box = document.querySelector('.box.is-orga-box.is-run');
          box?.scrollIntoView({ block: 'center', inline: 'center' });
          return box ? box.getAttribute('title') : null;
        });
        console.log('case Staff fusionnée:', found ? found.split(String.fromCharCode(10)).slice(0, 3).join(' / ') : 'aucune dans la fixture');
        await sleep(400);
        await shot('23-grille-staff-fusion');
        await page.evaluate(() => document.querySelector('.box.is-orga-box.is-run')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(400);
        await shot('23b-grille-staff-fusion-choisie');
      }
      if (want('staff')) {
        // Les places Staff (2026-10-24): the fixture's régie générale, one post held and one to
        // find, then the same lane in mode édition with its « + Staff » row.
        await tab('Grille');
        const toRegie = () =>
          page.evaluate(() =>
            [...document.querySelectorAll('.lane-label-name')]
              .find((el) => el.textContent === 'Régie générale')
              ?.scrollIntoView({ block: 'center' }),
          );
        await toRegie();
        await sleep(400);
        await shot('22-grille-staff');
        await page.click('.btn-emoji.is-framed');
        await sleep(400);
        await toRegie();
        await sleep(400);
        await shot('22b-grille-staff-edition');
        await page.keyboard.press('Escape');
        await sleep(300);
      }
      if (want('conflit')) {
        // Two places at once (2026-10-24): the fixture's Responsable on a créneau of another
        // pole during their window. The box and the band go red; the box opens the fiche.
        await tab('Grille');
        const found = await page.evaluate(() => {
          const box = document.querySelector('.box.is-orga-box.is-illegal');
          box?.scrollIntoView({ block: 'center', inline: 'center' });
          return {
            box: box !== null,
            bands: document.querySelectorAll('.organiser-band-item.is-illegal').length,
          };
        });
        console.log('conflit:', JSON.stringify(found));
        await sleep(400);
        await shot('23-grille-conflit');
        await page.click('.box.is-orga-box.is-illegal');
        await sleep(400);
        await shot('23b-grille-conflit-fiche');
      }
      if (want('responsable')) {
        // A responsable's window selected like a box (2026-10-24): a real click on the band, the
        // fiche in the pane, the person's other windows and boxes ringed, then Suppr.
        await tab('Grille');
        await page.evaluate(() =>
          document.querySelector('.organiser-band-item')?.scrollIntoView({ block: 'center', inline: 'center' }),
        );
        await sleep(300);
        await page.click('.organiser-band-item');
        await sleep(400);
        const picked = await page.evaluate(() => ({
          picked: document.querySelectorAll('.organiser-band-item.is-picked').length,
          kin: document.querySelectorAll('.organiser-band-item.is-kin, .box.is-orga-box.is-kin').length,
          row: !!document.querySelector('.panel-picked-row'),
          bands: document.querySelectorAll('.organiser-band-item').length,
        }));
        console.log('responsable:', JSON.stringify(picked));
        await shot('24-grille-responsable');
        await page.keyboard.press('Delete');
        await sleep(400);
        const after = await page.evaluate(() => ({
          bands: document.querySelectorAll('.organiser-band-item').length,
        }));
        console.log('responsable suppr:', JSON.stringify(after));
        await shot('24b-grille-responsable-suppr');
      }
      if (want('staff')) {
        // A Staff box selected like a bénévole's (2026-10-24): filled, fiche with the créneau lit,
        // then Suppr takes them out of it.
        await tab('Grille');
        const count = () => page.evaluate(() => document.querySelectorAll('.box.is-orga-box').length);
        const before = await count();
        await page.evaluate(() =>
          document.querySelector('.box.is-orga-box')?.scrollIntoView({ block: 'center', inline: 'center' }),
        );
        await sleep(300);
        await page.click('.box.is-orga-box');
        await sleep(400);
        const picked = await page.evaluate(() => ({
          picked: document.querySelectorAll('.box.is-orga-box.is-picked').length,
          kin: document.querySelectorAll('.box.is-orga-box.is-kin').length,
          row: !!document.querySelector('.panel-picked-row'),
        }));
        console.log('staff:', JSON.stringify({ before, ...picked }));
        await shot('25-grille-staff');
        await page.keyboard.press('Delete');
        await sleep(400);
        console.log('staff suppr:', JSON.stringify({ after: await count() }));
        await shot('25b-grille-staff-suppr');
      }
      if (want('edition')) {
        // Mode édition (2026-09-16): in, a place added, an edge pulled, a créneau created in the
        // void, Échap out; then the same on the montage, and leaving by changing tab. Each check
        // is printed, since this script asserts nothing.
        await tab('Grille');
        const state = () =>
          page.evaluate(() => ({
            editing: !!document.querySelector('.grid-scroll.is-editing'),
            button: document.querySelector('.btn-emoji.is-framed')?.textContent,
            corner: document.querySelector('.grid-corner-text')?.textContent,
          }));
        const laneTitles = () =>
          page.evaluate(() => [...document.querySelectorAll('.lane-track')[0].querySelectorAll('.shift')].slice(0, 2).map((el) => el.title.split('\n').slice(1, 3).join(' | ')));
        await page.click('.btn-emoji.is-framed');
        await sleep(400);
        console.log('edition entrée', JSON.stringify(await state()));
        await shot('23-grille-edition');

        const before = await laneTitles();
        await page.evaluate(() => document.querySelector('.lane-track .box.is-add')?.click());
        await sleep(300);
        console.log('edition plus', JSON.stringify(before[0]), '->', JSON.stringify((await laneTitles())[0]));

        // « − » on the same créneau, which is full: the last person leaves with the place.
        // Twice: the first takes the empty place the « + » made, the second the last person.
        await page.evaluate(() => document.querySelector('.lane-track .box.is-remove')?.click());
        await sleep(300);
        await page.evaluate(() => document.querySelector('.lane-track .box.is-remove')?.click());
        await sleep(300);
        console.log('edition moins', JSON.stringify((await laneTitles())[0]),
          await page.evaluate(() => document.querySelector('.toolbar-note')?.textContent));
        await shot('23b-grille-edition-moins');
        await page.click('button[title^="Annuler"]');
        await sleep(300);
        await page.click('button[title^="Annuler"]');
        await sleep(300);

        const grip = await page.$('.lane-track .shift .shift-grip.is-end');
        const gb = await grip.boundingBox();
        await page.mouse.move(gb.x + 3, gb.y + gb.height / 2);
        await page.mouse.down();
        await page.mouse.move(gb.x + 45, gb.y + gb.height / 2, { steps: 6 });
        await sleep(250);
        await shot('24-grille-edition-etirer');
        await page.mouse.up();
        await sleep(400);
        console.log('edition étirer', JSON.stringify(before), '->', JSON.stringify(await laneTitles()));

        // Walk the lanes until an empty stretch offers a créneau.
        let ghost = false;
        const tracks = await page.$$('.lane-track');
        for (const track of tracks) {
          const tb = await track.boundingBox();
          if (!tb || tb.y < 0 || tb.y > 950) continue;
          for (let x = tb.x + 5; x < Math.min(tb.x + tb.width, 1000) && !ghost; x += 12) {
            await page.mouse.move(x, tb.y + 10);
            ghost = !!(await page.$('.shift-ghost'));
          }
          if (ghost) break;
        }
        if (ghost) {
          await sleep(200);
          await shot('25-grille-edition-fantome');
          const count = (await state()).corner;
          await page.click('.shift-ghost');
          await sleep(400);
          console.log('edition créer', count, '->', (await state()).corner);
        } else {
          console.log('edition créer: aucun vide trouvé à l’écran');
        }
        await page.keyboard.press('Escape');
        await sleep(300);
        console.log('edition échap', JSON.stringify(await state()));

        // Leaving by changing tab.
        await page.click('.btn-emoji.is-framed');
        await sleep(200);
        await tab('Personnes');
        await tab('Grille');
        console.log('edition onglet', JSON.stringify(await state()));

        // The montage: événements.
        await clickButton(/^Montage$/);
        await sleep(800);
        await page.click('.btn-emoji.is-framed');
        await sleep(400);
        await shot('26-montage-edition');
        const events = await page.$('.lane.is-events .lane-track');
        const eb = await events.boundingBox();
        let eventGhost = false;
        for (let x = eb.x + 5; x < Math.min(eb.x + eb.width, 1000) && !eventGhost; x += 10) {
          await page.mouse.move(x, eb.y + 10);
          eventGhost = !!(await page.$('.shift-ghost'));
        }
        if (eventGhost) {
          await shot('27-montage-edition-fantome');
          const n = await page.$$eval('.phase-event-block', (els) => els.length);
          await page.click('.shift-ghost');
          await sleep(500);
          console.log('edition événement', n, '->', await page.$$eval('.phase-event-block', (els) => els.length),
            await page.evaluate(() => document.querySelector('input[name^="evenement-label-"]')?.value));
          await shot('28-montage-edition-cree');
        } else {
          console.log('edition événement: aucun vide trouvé à l’écran');
        }
        await page.keyboard.press('Escape');
        await sleep(300);
        console.log('edition montage échap', JSON.stringify(await state()));
        await clickButton(/^Exploit$/);
        await sleep(500);
      }
      if (want('durees')) {
        // The event's default length of a créneau, a pole set by hand in green, and the grid's
        // ghost following the pole's value.
        await tab('Réglages');
        await page.evaluate(() => document.querySelector('.setup-event .setup-group-toggle')?.click());
        await sleep(300);
        const field = await page.$('input[name="event-default-shift-hours"]');
        await field.click({ clickCount: 3 });
        await field.type('3');
        await sleep(300);
        await page.evaluate(() => document.querySelector('input[name="event-default-shift-hours"]')?.scrollIntoView({ block: 'center' }));
        await shot('60-reglages-duree-evenement');
      }
      if (want('polesplanning')) {
        // The poles are shaped from the planning since 2026-11-05: a name opens the pane, a dialog creates.
        await tab('Grille');
        await sleep(400);
        await page.evaluate(() => document.querySelector('.grid-corner .btn-emoji')?.click());
        await sleep(400);
        await shot('120-poles-mode-edition');
        await page.evaluate(() => document.querySelector('.pole-name-pick')?.click());
        await sleep(400);
        await shot('121-pole-volet');
        await page.evaluate(() => document.querySelector('.grid-add-pole button')?.scrollIntoView({ block: 'center' }));
        await page.evaluate(() => document.querySelector('.grid-add-pole button')?.click());
        await sleep(300);
        const named = await page.$('input[name="new-pole-name"]');
        if (named) await named.type('Nouveau pôle test');
        await sleep(200);
        await shot('122-pole-creation');
        await clickButton(/^Créer$/);
        await sleep(600);
        await shot('123-pole-cree');
        console.log('poles visibles', await page.$$eval('.pole-name-pick', (els) => els.map((el) => el.textContent).slice(-3)));
      }
      if (want('suivimails')) {
        await tab('Suivi et Mails');
        await sleep(300);
        await shot('125-suivi-mails');
        await clickButton(/^✉️ /);
        await sleep(300);
        await tall('126-suivi-mails-validation');
      }
      if (want('contreparties')) {
        await tab('Contreparties');
        await sleep(400);
        await tall('130-contreparties');
      }
      if (want('reglagesdesign')) {
        // Every category of the Réglages sub-tabs (2026-11-05), one PNG each.
        for (const [sub, cats] of [
          ['Réglages', ["L'événement", 'Tranches horaires', 'Infos pratiques', 'Compétences', 'Frais de déplacement', 'Réglages avancés']],
          ['Contreparties', ['Règles', 'Repas et tickets boisson', 'Billetterie', 'Vêtements']],
          ['Suivi et Mails', ['Étapes et mails', "Adresse d'envoi", 'Mails de test', 'Discussions WhatsApp']],
          ['Montage / Démontage', ['Commun aux phases', 'Montage']],
        ]) {
          await tab(sub);
          await sleep(300);
          for (const [i, cat] of cats.entries()) {
            await page.evaluate((label) => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === label)?.click(), cat);
            await sleep(250);
            await shot(`14${sub.length % 10}${i}-reglages-${cat.replace(/[^a-z]/gi, '').toLowerCase()}`);
          }
        }
      }
      if (want('reglagestel')) {
        await tab('Contreparties');
        await page.setViewport({ width: 390, height: 800 });
        await sleep(500);
        await shot('149-reglages-telephone');
        await page.setViewport({ width: 1600, height: 1000 });
        await sleep(300);
      }
      if (want('tableau')) {
        await tab('Tableau de bord');
        await tall('40-tableau');
      }
      if (want('import')) {
        await tab('Import');
        await shot('50-import');
      }
      if (want('preparer')) {
        // A festival-shaped export, invented answers, loaded as a file: the setup the form proposes.
        await tab('Import');
        const q = (v) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
        const rows = [
          ['Horodateur', 'Adresse e-mail', 'Nom', 'Prénom', 'Peux-tu faire des shifts de nuit ? (entre 3h et 7h)', 'Quels jours es-tu dispo sur le montage ?', 'Est-ce que tu serais dispo pour le pré-montage aussi ?', 'A quelle heure peux-tu arriver vendredi 18 Septembre ?', 'A quelle heure dois-tu repartir dimanche 20 Septembre ?', "Où es-tu le plus à l'aise ? Ton premier choix.", "Où es-tu le plus à l'aise ? Ton deuxième choix."],
          ['01/06/2026 10:00:00', 'a@exemple.org', 'Alpha', 'Ana', 'Oui', 'Mardi 15 septembre (montage)', 'Oui', 'Avant 14h', 'Après 18h', 'Bar', 'Maraude (Réduction des risques)'],
          ['02/06/2026 10:00:00', 'b@exemple.org', 'Beta', 'Ben', 'Non je ne peux pas', 'Mercredi 16 septembre (montage)', 'Non', 'Entre 16h et 18h', 'Entre 14h et 16h', 'Maraude', 'Brigade verte (nettoyage site, toilettes sèches)'],
          ['03/06/2026 10:00:00', 'c@exemple.org', 'Gamma', 'Cléo', 'Oui mais je préfère ne pas', '', 'Oui', 'Avant 14h', 'Après 18h', 'Bar', 'Brigade verte (nettoyage site, toilettes sèches)'],
        ];
        const file = path.join(require('node:os').tmpdir(), 'aya-regie-formulaire-exemple.csv');
        require('node:fs').writeFileSync(file, rows.map((r) => r.map(q).join(',')).join('\n'));
        const input = await page.$('input[type="file"][accept=".csv,text/csv"]');
        await input.uploadFile(file);
        await sleep(800);
        await page.evaluate(() => {
          const card = document.querySelector('.setup-from-form');
          card?.querySelector('button')?.click();
          card?.scrollIntoView();
        });
        await sleep(300);
        await tall('105-import-preparer');
        await clickButton(/^Appliquer ces réglages$/);
        await sleep(800);
        await shot('106-import-reglages-appliques');
      }
      if (want('aregler')) {
        // « À régler », 2026-10-22: two fiches sharing an unread answer, one interpreted, one sentence.
        await tab('Import');
        const q = (v) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
        const rows = [
          ['Horodateur', 'Adresse e-mail', 'Nom', 'Prénom', 'Ton premier choix.', 'Ton deuxième choix.'],
          ['01/06/2026 10:00:00', 'a@exemple.org', 'Alpha', 'Ana', "Je m'en fous", 'Bar'],
          ['02/06/2026 10:00:00', 'b@exemple.org', 'Beta', 'Ben', "Je m'en fous", '🛠️ VOLANTES (polyvalent)'],
          ['03/06/2026 10:00:00', 'c@exemple.org', 'Gamma', 'Cléo', '🛠️ VOLANTES (polyvalent)', 'Bar et Plonge'],
        ];
        const file = path.join(require('node:os').tmpdir(), 'aya-regie-a-regler.csv');
        require('node:fs').writeFileSync(file, rows.map((r) => r.map(q).join(',')).join('\n'));
        const input = await page.$('input[type="file"][accept=".csv,text/csv"]');
        await input.uploadFile(file);
        await sleep(800);
        await page.evaluate(() => document.querySelector('.import-todo')?.scrollIntoView());
        await sleep(300);
        await shot('53-import-a-regler');
        // Since 2026-10-23 the fiche opens on the right, level with its line, and nothing scrolls.
        const lineTop = await page.evaluate(() => {
          const button = [...document.querySelectorAll('.import-todo-people button')].at(-1);
          const top = button.closest('.import-todo-item').getBoundingClientRect().top;
          button.click();
          return Math.round(top);
        });
        await sleep(700);
        const ficheTop = await page.evaluate(() => Math.round(document.querySelector('.import-side-fiche')?.getBoundingClientRect().top ?? -1));
        await shot('54-import-sur-la-fiche');
        await page.evaluate(() => [...document.querySelectorAll('.import-side-fiche button')].find((b) => /Enregistrer/.test(b.textContent || ''))?.click());
        await sleep(900);
        problems.push(`${scheme} a-regler: ligne à ${lineTop}, fiche à ${ficheTop}, après Enregistrer fiche ${await page.evaluate(() => (document.querySelector('.import-side-fiche') ? 'encore ouverte' : 'fermée'))}`);
        await shot('55-import-retour-liste');
        await page.evaluate(() => {
          const select = document.querySelector('.import-todo-decide select');
          select.value = '0';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await sleep(300);
        await clickButton(/^Retenir pour /).catch(() => problems.push(`${scheme} a-regler: pas de bouton Retenir`));
        await sleep(600);
        await shot('56-import-reponse-retenue');
        await tab('Personnes');
        await tab('Import');
        await sleep(600);
        problems.push(`${scheme} a-regler: après Personnes, import ${await page.evaluate(() => (document.querySelector('.import-todo') ? 'toujours là' : 'perdu'))}`);
        await page.evaluate(() => document.querySelector('.import-todo')?.scrollIntoView());
        await shot('57-import-apres-personnes');
      }
      if (want('binomes')) {
        // 2026-10-22: a binôme settled on a fiche still being imported; a pole chosen twice.
        await tab('Import');
        const q = (v) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
        const rows = [
          ['Horodateur', 'Adresse e-mail', 'Nom', 'Prénom', 'Ton premier choix.', 'Ton deuxième choix.', 'Avec qui veux-tu être en binôme ?'],
          ['01/06/2026 10:00:00', 'a@exemple.org', 'Alpha', 'Ana', 'Bar', 'Bar', 'la grande du bar'],
          ['02/06/2026 10:00:00', 'b@exemple.org', 'Beta', 'Ben', 'Bar', '', ''],
        ];
        const file = path.join(require('node:os').tmpdir(), 'aya-regie-binomes.csv');
        require('node:fs').writeFileSync(file, rows.map((r) => r.map(q).join(',')).join('\n'));
        const input = await page.$('input[type="file"][accept=".csv,text/csv"]');
        await input.uploadFile(file);
        await sleep(800);
        await page.evaluate(() => [...document.querySelectorAll('.import-todo-people button')].at(-1)?.click());
        await sleep(900);
        await page.evaluate(() => {
          const select = document.querySelector('.import-buddies .buddy-add select');
          const ben = [...select.options].find((o) => /Ben/.test(o.textContent));
          select.value = ben.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await sleep(200);
        await page.evaluate(() => [...document.querySelectorAll('.import-buddies button')].find((b) => b.textContent === 'Ajouter')?.click());
        await sleep(400);
        await page.evaluate(() => document.querySelector('.import-buddies')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        problems.push(`${scheme} binomes: ${await page.evaluate(() => document.querySelector('.import-buddies')?.textContent ?? 'absent')}`);
        problems.push(`${scheme} binomes: choix identique ${await page.evaluate(() => (/choisi deux fois/.test(document.body.textContent) ? 'encore signalé' : 'plus signalé'))}`);
        await shot('58-import-binome');
        // 2026-10-28: « Ignorer » on the name nobody recognised; the file is re-read without its warning.
        await page.evaluate(() => [...document.querySelectorAll('.import-buddies button')].find((b) => b.textContent === 'Ignorer')?.click());
        await sleep(600);
        problems.push(`${scheme} binomes: après Ignorer ${await page.evaluate(() => document.querySelector('.import-buddies')?.textContent ?? 'absent')}`);
        await page.evaluate(() => document.querySelector('.import-buddies')?.scrollIntoView({ block: 'center' }));
        await shot('58b-import-binome-ignore');
      }
      if (want('historique')) {
        await tab('Historique');
        await page.evaluate(() => [...document.querySelectorAll('.stack-head button')].forEach((b) => b.click()));
        await sleep(600);
        await shot('60-historique-open');
      }
      if (want('logistique')) {
        // ToDo of 2026-11-05 b: the kinds of person, the door and the garments, Personnes read.
        await tab('Types de personnes');
        await sleep(300);
        await shot('130-types-de-personnes');
        await tab('Billetterie');
        await sleep(300);
        // Values that are not the default, to see them green here, in Personnes and on the fiche.
        await page.evaluate(() => {
          const line = document.querySelector('tr[data-person^="benevole|"]');
          const select = line?.querySelector('select');
          const other = [...(select?.options || [])].find((o) => o.value !== select.value);
          if (select && other) {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, other.value);
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await sleep(300);
        await page.click('tr[data-person^="benevole|"] td.catering-count input', { clickCount: 3 });
        await page.keyboard.type('9');
        await page.keyboard.press('Enter');
        await sleep(400);
        await shot('131-billetterie');
        await tab('Vêtements');
        await sleep(300);
        await shot('132-vetements');
        await tab('Personnes');
        await sleep(300);
        await shot('133-personnes-info');
        await page.select('select[aria-label="Colonnes affichées"]', 'contreparties');
        await sleep(300);
        await shot('134-personnes-contreparties');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await clickButton(/^Tout déplier$/);
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.panel-section-title')].find((t) => t.textContent === "À l'entrée")?.scrollIntoView({ block: 'start' }));
        await sleep(200);
        await shot('135-fiche-contreparties');
        await page.evaluate(() => document.querySelector('button[aria-label="Mode édition"]')?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.panel-section-title')].find((t) => t.textContent === "À l'entrée")?.scrollIntoView({ block: 'start' }));
        await sleep(200);
        await shot('136-fiche-contreparties-edition');
        await clickButton(/^Modifier les repas dans Catering$/);
        await sleep(500);
        await shot('137-catering-depuis-fiche');
        await tab('Personnes');
        await sleep(300);
        await page.evaluate(() => document.querySelector('button[aria-label="Mode édition"]')?.click());
      }
      if (want('vetements')) {
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await clickButton(/^Tout déplier$/);
        await sleep(300);
        await tall('97b-personnes-vetements-fiche');
        await page.select('select[aria-label="Ajouter une personne"]', 'benevole');
        await sleep(300);
        await shot('97c-personnes-ajout-benevole');
        await page.keyboard.press('Escape');
        await tab('Réglages');
        await clickButton(/^Vêtements/);
        await sleep(300);
        await page.evaluate(() => document.querySelector('.setup-clothing')?.scrollIntoView());
        await sleep(200);
        await shot('97d-reglages-vetements');
        await clickButton(/^Prestataires/);
        await sleep(300);
        await page.evaluate(() => document.querySelector('.setup-prestataire')?.scrollIntoView());
        await sleep(200);
        await shot('97e-reglages-prestataires');
      }
      if (want('reglages')) {
        await tab('Réglages');
        await shot('70-reglages');
      }
      if (want('presence')) {
        // 2026-11-10: the orga kinds on the whole phase, ticked in Réglages > Montage / Démontage.
        await tab('Montage / Démontage');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === 'Montage')?.click());
        await sleep(300);
        await page.evaluate(() => {
          const box = [...document.querySelectorAll('.setup-toggle')].find((l) => /^Staff présents/.test(l.textContent || ''));
          box?.scrollIntoView({ block: 'center' });
          box?.querySelector('input')?.click();
        });
        await sleep(500);
        await shot('71-montage-presence-staff');
        await tab('Types de personnes');
        await sleep(300);
        await shot('72-types-presence');
      }
      if (want('superpose')) {
        // 2026-10-22: two événements created on the same half-day, picked in Réglages, must stack
        // on the montage grid instead of hiding each other.
        await tab('Montage / Démontage');
        await clickButton(/^Montage(?! et)/);
        await sleep(300);
        for (const name of ['Installation son', 'Chargement lumière']) {
          await page.evaluate((value) => {
            const input = document.querySelector('input[placeholder="Déchargement du camion"]');
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            set.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const select = document.querySelector('select[aria-label="Demi-journée du nouvel événement"]');
            const pick = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
            pick.call(select, select.options[Math.min(1, select.options.length - 1)].value);
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }, name);
          await sleep(200);
          await clickButton(/^Ajouter un événement$/);
          await sleep(300);
        }
        await tall('76-reglages-evenements-jour');
        await tab('Grille');
        await clickButton(/^Montage$/);
        await sleep(800);
        await shot('36-montage-superposes');
        // Their démontage copies, swapped names and same time of day.
        await clickButton(/^Démontage$/);
        await sleep(800);
        await shot('37-demontage-copies');
        await clickButton(/^Exploit$/);
        await tab('Montage / Démontage');
        await clickButton(/^Montage et démontage/);
        await sleep(300);
        await tall('77-montage-demontage-commun');
      }
      if (want('evenement')) {
        await tab('Réglages');
        await clickButton(/^L'événement/);
        await tall('74-reglages-evenement');
      }
      if (want('correspondance')) {
        await tab('Import');
        const input = await page.$('input[type="file"][accept=".csv,text/csv"]');
        await input.uploadFile(path.join(__dirname, '..', '..', 'tools', 'out', 'formulaire-test.csv'));
        await sleep(1500);
        await clickButton(/^Correspondance du formulaire/);
        await tall('52-import-correspondance');
        // 2026-11-02: one question shown on the fiches.
        await clickButton(/^Ajouter une question$/);
        await sleep(1200);
        await page.evaluate(() => [...document.querySelectorAll('.panel-section-title')].find((t) => /Questions affichées/.test(t.textContent || ''))?.scrollIntoView({ block: 'start' }));
        await sleep(300);
        await shot('52b-import-questions-fiches');
      }
      if (want('avances')) {
        await tab('Réglages');
        await clickButton(/^Réglages avancés/);
        // Two changes, so the green of a by-hand mode and a by-hand weight are both on the shot.
        // One click per tick: two edits dispatched in the same tick would build on the same plan.
        const pick = (label, mode) => page.evaluate((label, mode) => {
          const row = [...document.querySelectorAll('.advanced-row')].find((r) => r.querySelector('.rule-label')?.textContent === label);
          [...(row?.querySelectorAll('.mode-choice') ?? [])].find((b) => b.textContent === mode)?.click();
        }, label, mode);
        await pick('Sur un pôle refusé', 'Poids');
        await sleep(300);
        await pick('Trop de blocs de travail', 'Ignoré');
        await sleep(400);
        await page.evaluate(() => document.querySelector('.setup-advanced')?.scrollIntoView());
        await sleep(300);
        await shot('71-reglages-avances');
        await page.evaluate(() => document.querySelector('.setup-advanced')?.scrollIntoView());
        await tall('72-reglages-avances-tall');
      }
      if (want('rythmestaff')) {
        // 2026-11-19: the rhythm rules on the Staff, switched on at « Erreur », the group, then the
        // grid's Staff boxes and an orga's « Souhaits et rythme » in Personnes.
        await tab('Réglages');
        await clickButton(/^Réglages avancés/);
        await page.select('select[name="staff-rhythm-on"]', 'oui');
        await sleep(300);
        await page.select('select[name="staff-rhythm-level"]', 'error');
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.panel-section-title')].find((t) => t.textContent === 'Règles de rythme des Staff')?.scrollIntoView());
        await sleep(300);
        await shot('73-reglages-rythme-staff');
        await tab('Grille');
        await sleep(500);
        console.log('rythme staff:', JSON.stringify(await page.evaluate(() => ({
          red: document.querySelectorAll('.box.is-orga-box.is-illegal').length,
          orgas: document.querySelectorAll('.box.is-orga-box').length,
        }))));
        await page.evaluate(() => document.querySelector('.box.is-orga-box.is-illegal')?.scrollIntoView({ block: 'center', inline: 'center' }));
        await sleep(300);
        await shot('73b-grille-rythme-staff');
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="orga|"] td:nth-child(2)')?.click());
        await sleep(400);
        await clickButton(/^Tout déplier$/).catch(() => {});
        await page.click('.panel.is-person .fiche-head .btn-emoji');
        await sleep(300);
        await tall('73c-personnes-fiche-staff-souhaits');
      }
      if (want('symboles')) {
        // 2026-10-29: arms per créneau and the grid's own symbols, then the grid that draws them.
        await tab('Réglages');
        await clickButton(/^Réglages avancés/);
        await page.select('select[aria-label="Où dessiner les bras"]', 'creneau');
        await sleep(300);
        const typeMark = async (label, value) => {
          const input = await page.$(`input[aria-label="Symbole: ${label}"]`);
          await input.click({ clickCount: 3 });
          await input.type(value);
          await page.keyboard.press('Enter');
          await sleep(300);
        };
        await typeMark('Staff', '🧢');
        await typeMark('Expert', '🏅');
        await page.evaluate(() => [...document.querySelectorAll('.panel-section-title')].find((t) => t.textContent === 'Symboles de la grille')?.scrollIntoView());
        await sleep(300);
        await shot('73-reglages-symboles');
        await tab('Grille');
        await page.evaluate(() => [...document.querySelectorAll('.phase-switch button')].find((b) => b.textContent.startsWith('Exploit'))?.click());
        await sleep(600);
        await shot('73b-grille-symboles');
      }
      if (want('ignorer')) {
        // 2026-10-29: « Ignorer » on a signalement of a box, then the fiche's « Signalements ignorés ».
        await tab('Grille');
        await page.evaluate(() => document.querySelector('.box.is-illegal:not(.is-orga-box), .box.is-warned:not(.is-orga-box)')?.click());
        await sleep(400);
        await page.evaluate(() => document.querySelector('.fiche-warning')?.setAttribute('open', ''));
        await sleep(200);
        await shot('74-signalement-avant');
        await page.evaluate(() => document.querySelector('.issue-ignore')?.click());
        await sleep(400);
        // A red one asks first.
        await page.evaluate(() => [...document.querySelectorAll('.modal button, dialog button, .confirm-dialog button')].find((b) => b.textContent === 'Ignorer')?.click());
        await sleep(400);
        await shot('74b-signalement-ignore');
        await clickButton(/^Voir dans Personnes|^Ouvrir dans Personnes/).catch(() => {});
        await sleep(500);
        await page.evaluate(() => [...document.querySelectorAll('.fiche-fold-title')].find((t) => t.textContent === 'Signalements ignorés')?.closest('button, summary')?.click());
        await sleep(300);
        await tall('74c-signalements-ignores');
      }
      if (want('collab')) {
        // 2026-10-29: a second tab of the same browser selects a box; this one sees its dot and ring.
        await tab('Grille');
        const other = await context.newPage();
        await other.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
        await other.goto(URL, { waitUntil: 'networkidle0' });
        await other.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Équilibré [(]montage/.test((b.textContent || '').trim()))?.click());
        await sleep(1500);
        await other.evaluate(() => document.querySelector('.box:not(.is-orga-box):not(.is-empty)')?.click());
        await sleep(4500);
        await page.bringToFront();
        await sleep(300);
        await shot('75-collab-presence');
        await other.close();
      }
      if (want('bracelets')) {
        // 2026-10-22: bracelets that add up, a wristband per billet, guest types in Réglages.
        await tab('Personnes');
        await page.evaluate(() => {
          const row = document.querySelector('tr[data-person^="orga|"]');
          row?.scrollIntoView({ block: 'center' });
          row?.querySelector('details.bracelet-pick > summary')?.click();
        });
        await sleep(400);
        await shot('95-personnes-bracelets');
        await page.select('select[aria-label="Ajouter une personne"]', 'extra:partenaire');
        await sleep(300);
        await page.type('input[name="new-first"]', 'Noa');
        await shot('96a-personnes-ajout-partenaire');
        await clickButton(/^Créer la fiche$/);
        await sleep(500);
        await shot('96-personnes-invite-partenaire');
        await tab('Réglages');
        await clickButton(/^Billetterie/);
        await sleep(300);
        await tall('78-reglages-billetterie');
      }
      if (want('attente')) {
        // « Mettre en liste d'attente » asks first and lists the créneaux it empties (2026-10-25).
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await clickButton(/^Mettre en liste d'attente$/);
        await sleep(300);
        await shot('85b-personnes-attente-confirmation');
        await page.keyboard.press('Escape');
        await sleep(200);
      }
      if (want('personnes') || want('billetterie')) {
        await tab('Personnes');
        await shot('85-personnes');
        // A click on a bénévole's row opens the fiche beside the list; the arrow walks to the next.
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await shot('86-personnes-fiche-benevole');
        // Folded in categories since 2026-10-24: the same fiche with every category open.
        await clickButton(/^Tout déplier$/);
        await tall('86b-personnes-fiche-depliee');
        await page.keyboard.press('ArrowDown');
        await sleep(400);
        // The 🖍️ at the top right of the fiche (2026-10-24): the same fiche, its fields in place.
        const pencil = () => page.click('.panel.is-person .fiche-head .btn-emoji');
        await pencil();
        await sleep(300);
        await tall('87-personnes-fiche-edition');
        // The mode follows the arrow keys and the clicks, so the orga opens in it too.
        await page.evaluate(() => document.querySelector('tr[data-person^="orga|"] td:nth-child(2)')?.click());
        await sleep(400);
        await tall('88-personnes-fiche-orga');
        await pencil();
        await sleep(300);
        await tall('88b-personnes-fiche-orga-lecture');
        // Bénévole ↔ orga: the proposal, then the fiche it lands on, then back with Ctrl+Z.
        // (« Statut » is a category: opened by the « Tout déplier » above, remembered.)
        await clickButton(/^Passer bénévole…$/);
        await page.evaluate(() => document.querySelector('.convert-box')?.scrollIntoView());
        await sleep(300);
        await shot('93-personnes-passage-proposition');
        await clickButton(/^Confirmer le passage bénévole$/);
        await sleep(500);
        await shot('94-personnes-passage-fait');
        await clickButton(/^↶$/);
        await sleep(500);
        await page.select('select[aria-label="Colonnes affichées"]', 'contact');
        await sleep(300);
        await shot('89-personnes-contact');
        await page.select('select[aria-label="Colonnes affichées"]', 'contreparties');
        await page.type('input[name="people-search"]', 'mar');
        await sleep(400);
        await shot('90-personnes-contreparties-search');
        // The way in from the grid: a bénévole's box, then « Ouvrir dans Personnes ».
        await tab('Grille');
        await page.evaluate(() => document.querySelector('.box:not(.is-empty)')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await sleep(400);
        await shot('91-grille-ouvrir-dans-personnes');
        await clickButton(/^Ouvrir dans Personnes$/);
        await sleep(400);
        await shot('92-personnes-depuis-grille');
        // The reserve, listed apart under everybody else: put the open bénévole in it, then undo.
        await page.$eval('input[name="people-search"]', (el) => { el.value = ''; });
        await clickButton(/^Mettre en liste d'attente$/).catch(() => {});
        await sleep(400);
        await page.evaluate(() => document.querySelector('.people-reserve')?.scrollIntoView());
        await sleep(300);
        await shot('95-personnes-reserve');
        // The same person in the grid's « Liste d'attente » tab, ready to drag onto a créneau.
        await tab('Grille');
        await clickButton(/^Liste d'attente/);
        await shot('95b-grille-liste-attente');
        await clickButton(/^Disponibles/);
        await tab('Personnes');
        await clickButton(/^↶$/);
        await sleep(400);
      }
      if (want('validation')) {
        // La validation des inscriptions: ⏳ on the grid, the column in Personnes, the preview of
        // the mail, the failure the fixtures record (no mail server), the Réglages card. Undone after.
        await tab('Grille');
        await shot('105-grille-inscriptions');
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await shot('106-personnes-fiche-inscription');
        await clickButton(/^Valider$/);
        await sleep(300);
        await tall('107-personnes-validation-apercu');
        // One mail edited for this person only (2026-11-02).
        await clickButton(/^Modifier ce mail$/);
        await sleep(300);
        await tall('107b-personnes-validation-modifier');
        await clickButton(/^Valider (et envoyer|sans mail)$/);
        await sleep(600);
        await shot('108-personnes-validee-mail');
        await clickButton(/^↶$/);
        await sleep(400);
        await tab('Suivi et Mails');
        await page.evaluate(() => document.querySelector('.setup-application .is-fixed button')?.click());
        await sleep(400);
        await tall('109-reglages-mails');
      }
      if (want('candidature')) {
        // Le suivi des candidatures: the Candidature columns, a fiche cancelled while still placed,
        // then the steps card in Réglages. Everything undone after.
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        // Two buttons since 2026-10-24 in place of the list: « Annuler », then its window.
        await clickButton(/^Annuler$/);
        await clickButton(/^Annuler (sans mail|sans envoyer de mail|et envoyer)$/);
        await sleep(400);
        await shot('97-personnes-fiche-annulee');
        await clickButton(/^↶$/);
        await sleep(400);
        // Availability day by day, and the montage days ticked, lower on the same fiche.
        await page.evaluate(() => document.querySelector('.availability-day')?.scrollIntoView({ block: 'start' }));
        await sleep(300);
        await shot('99-personnes-fiche-jours');
        await tab('Suivi et Mails');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === "Étapes et mails")?.click());
        await sleep(400);
        await shot('98-reglages-suivi');
        // Competences: declare one, then see it on a fiche.
        await page.evaluate(() => {
          const card = document.querySelector('.setup-skills');
          card?.querySelector('button')?.click();
          card?.scrollIntoView();
        });
        await sleep(300);
        await page.type('input[name="new-skill"]', 'Permis B');
        await page.keyboard.press('Enter');
        await sleep(400);
        await shot('100-reglages-competences');
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await page.evaluate(() => document.querySelector('.skill-picker')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        await shot('101-personnes-fiche-competences');
        // Teams: switch the mode on, make a team of three, then select one of them on the grid.
        await tab('Équipes');
        await page.click('input[name="teams-enabled"]');
        await clickButton(/^Ajouter une équipe$/);
        for (let i = 0; i < 3; i++) {
          await page.evaluate(() => {
            const select = document.querySelector('select[name^="team-add-"]');
            const option = select?.options[1];
            if (select && option) {
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
              setter.call(select, option.value);
              select.dispatchEvent(new Event('change', { bubbles: true }));
            }
          });
          await sleep(300);
        }
        await shot('102-logistique-equipes');
        // Side activities: declare one, tick it on a fiche, read the list back.
        await tab('Activités annexes');
        await page.type('input[name="new-side-activity"]', 'Pré-montage');
        await page.keyboard.press('Enter');
        await sleep(300);
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await page.evaluate(() => document.querySelector('input[name^="fiche-activity-"]')?.click());
        await sleep(300);
        await tab('Activités annexes');
        await shot('103-logistique-activites');
      }
      if (want('magasin')) {
        // Le Magasin: two lines, one of them lent and out.
        await tab('Magasin');
        await clickButton(/^Ajouter du matériel$/);
        await clickButton(/^Ajouter du matériel$/);
        await page.type('input[name="equipment-name-materiel-1"]', 'Tonnelle 3x3');
        await page.type('input[name="equipment-lender-materiel-1"]', 'Mairie');
        await page.select('select[name="equipment-status-materiel-1"]', 'sorti');
        await page.type('input[name="equipment-holder-materiel-1"]', 'Bar');
        await page.type('input[name="equipment-name-materiel-2"]', 'Rallonges 25 m');
        await sleep(400);
        await shot('104-magasin');
      }
      if (want('catering')) {
        await tab('Catering');
        await shot('80-catering');
        await page.evaluate(() => document.querySelector('.screen-body')?.scrollTo(0, 99999));
        await sleep(300);
        await shot('81-catering-bottom');
      }
      if (want('suivi')) {
        // Le suivi par mail: the Mails tab, the validation of everybody placed with its list of
        // names, a step's sending, a validated fiche, the step's mail in Réglages, then the
        // bénévole page opened by the personal link with its questions. Last, since it leaves the app.
        // The test address first, so the windows below offer « Envoyer un test ».
        await tab('Suivi et Mails');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === 'Mails de test')?.click());
        await sleep(300);
        await page.type('input[name="test-mail-address"]', 'regie@example.org');
        await page.keyboard.press('Enter');
        await sleep(400);
        await shot('118-reglages-mail-test');
        await tab('Mails');
        await shot('110-mails');
        await clickButton(/^Valider les \d+ personnes? placées?$/);
        await sleep(300);
        await shot('111-mails-validation-liste');
        await clickButton(/^Valider (et envoyer|\d+, envoyer)/);
        await sleep(2500);
        await clickButton(/^Arrêter$/).catch(() => {});
        await sleep(2000);
        await tall('112-mails-apres-validation');
        await clickButton(/^Envoyer aux \d+ qui ne l'ont pas reçu$/).catch(() => {});
        await sleep(300);
        await page.evaluate(() => {
          // The planning step's list rather than the first card's, when it is offered.
          const open = document.querySelector('.dialog-backdrop');
          if (open) open.click();
          const cards = [...document.querySelectorAll('.mails-step')];
          const planning = cards.find((c) => (c.querySelector('h2')?.textContent || '').trim() === 'Planning');
          [...(planning?.querySelectorAll('button') || [])].find((b) => /^Envoyer aux/.test(b.textContent || ''))?.click();
        });
        await sleep(400);
        await clickButton(/^Envoyer un test à /).catch(() => {});
        await sleep(800);
        await shot('113-mails-envoi-planning');
        await page.keyboard.press('Escape');
        await sleep(300);
        await tab('Personnes');
        await page.evaluate(() => document.querySelector('tr[data-person^="benevole|"] td:nth-child(2)')?.click());
        await sleep(400);
        await page.evaluate(() => document.querySelector('.followup-steps')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        await shot('114-personnes-fiche-suivi');
        await tab('Suivi et Mails');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === "Étapes et mails")?.click());
        await sleep(300);
        await page.evaluate(() => {
          const rows = [...document.querySelectorAll('.setup-application .setup-step')];
          const planning = rows.find((r) => r.querySelector('input')?.value === 'Planning');
          [...(planning?.querySelectorAll('button') || [])].find((b) => /Mail/.test(b.textContent || ''))?.click();
        });
        await sleep(400);
        await tall('115-reglages-etape-mail');
        await page.setViewport({ width: 420, height: 900 });
        await page.goto(`${URL}?code=2FQ6Q6BR`, { waitUntil: 'networkidle0' });
        await sleep(1200);
        await shot('116-benevole-questions');
        await clickButton(/^Oui$/).catch(() => {});
        await sleep(1200);
        await shot('117-benevole-reponse');
        await page.setViewport({ width: 1600, height: 1000 });
      }
      if (want('whatsapp')) {
        // WhatsApp (2026-10-26): the links card of Réglages, then a bénévole placed on the pole that
        // has a discussion, on their own page.
        await tab('Suivi et Mails');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === "Discussions WhatsApp")?.click());
        await sleep(400);
        await tall('120-reglages-whatsapp');
        await page.setViewport({ width: 420, height: 900 });
        await page.goto(`${URL}?code=KUQ3GN52`, { waitUntil: 'networkidle0' });
        await sleep(1200);
        await tall('121-benevole-whatsapp');
        await page.setViewport({ width: 1600, height: 1000 });
      }
      // 2026-11-02: Réglages > Adresse d'envoi, opened, with Gmail picked (its tips show).
      if (want('adresse')) {
        await tab('Suivi et Mails');
        await page.evaluate(() => [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent === "Adresse d'envoi")?.click());
        await sleep(400);
        await clickButton(/^Gmail$/).catch(() => {});
        await sleep(300);
        await tall('125b-reglages-adresse-envoi');
      }
      if (want('ventes')) {
        // Suivi > Ventes (2026-11-17), on made-up sales kept in localStorage: three editions laid on
        // J-n, three curves and their total, one name left to sort, then a crosshair on a chart.
        await page.evaluate(() => {
          const day = 86400000;
          const rows = (edition, j0, n, seed, names) => {
            const out = [];
            let s = seed;
            for (let i = 0; i < n; i++) {
              s = (s * 9301 + 49297) % 233280;
              const r = s / 233280;
              const before = Math.floor(Math.pow(r, 2.2) * 150) + (i % 7 === 0 ? 0 : 1);
              const name = names[i % names.length];
              out.push({ itemId: `${edition}-${i}`, soldAt: new Date(Date.parse(j0) - before * day).toISOString(), name, kind: 'billet', state: i % 41 === 0 ? 'annule' : 'ok', amountCents: 1500 });
            }
            return out;
          };
          const now = Date.now();
          const j0 = '2027-03-20T11:00:00.000Z';
          const current = rows('courante', j0, 900, 7, ['Pass Complet', 'Pass Complet', 'Pass Soirée', 'Tombola', 'Pass solidaire']).filter((r) => Date.parse(r.soldAt) <= now || true);
          const data = {
            editions: [
              { edition: '2025', label: '2025', eventDate: '2025-03-22T11:00:00.000Z' },
              { edition: '2026', label: '2026', eventDate: '2026-03-21T11:00:00.000Z' },
              { edition: 'courante', label: 'Cette édition', eventDate: j0 },
            ],
            items: {
              2025: rows('2025', '2025-03-22T11:00:00.000Z', 1000, 3, ['Carton plein 25', 'Carton plein 25', 'Double quine 25', 'Tombo']),
              2026: rows('2026', '2026-03-21T11:00:00.000Z', 1200, 5, ['Carton plein 26', 'Carton plein 26', 'Double quine 26', 'Tombol']),
              courante: [
                ...current.map((r) => ({ ...r, soldAt: new Date(Math.min(Date.parse(r.soldAt), Date.parse(j0) - 115 * day + (Date.parse(r.soldAt) % (40 * day)))).toISOString() })),
                // Today's sales, for « Aujourd'hui » (2026-11-19).
                ...Array.from({ length: 28 }, (_, i) => ({ itemId: `today-${i}`, soldAt: new Date(now - i * 60000).toISOString(), name: i % 3 ? 'Pass Complet' : 'Pass Soirée', kind: 'billet', state: 'ok', amountCents: 1500 })),
              ],
            },
            curves: [
              { key: 'carton', label: 'Carton plein', inTotal: true, color: 'bleu' },
              { key: 'soiree', label: 'Double quine', inTotal: true, color: 'ambre' },
              { key: 'tombola', label: 'Tombola', inTotal: false, color: 'violet' },
            ],
            weights: { 'Pass Soirée': 2 },
            // D'où viennent les participants (2026-11-19): made-up answers, counted as stored.
            originQuestions: { courante: 'Votre code postal', 2026: 'Code postal' },
            origins: {
              courante: [
                ['69001', 96], ['69100', 71], ['69', 22], ['38000', 64], ['38100', 18], ['01000', 21], ['42000', 12], ['71000', 9], ['26000', 6],
                ['65000', 7], ['34000', 11], ['33000', 4], ['75011', 8], ['69003', 3], ['13001', 3], ['44000', 2], ['2A', 1], ['97400', 2],
                ['Belgique', 3], ['Italie', 5], ['Suisse', 4], ['Villeurbanne', 6], ['France', 2], ['rhône', 3],
              ].map(([answer, count]) => ({ answer, count })),
              2026: [['69001', 120], ['38000', 80], ['01000', 30], ['Italie', 6]].map(([answer, count]) => ({ answer, count })),
            },
            mapping: { 'Carton plein 25': 'carton', 'Carton plein 26': 'carton', 'Pass Complet': 'carton', 'Double quine 25': 'soiree', 'Double quine 26': 'soiree', 'Pass Soirée': 'soiree', Tombo: 'tombola', Tombol: 'tombola', Tombola: 'tombola' },
          };
          localStorage.setItem('aya-ventes', JSON.stringify({ 'balanced+phases': data }));
        });
        await tab('Ventes');
        await sleep(800);
        await tall('v1-ventes');
        const box = await page.evaluate(() => {
          const svg = document.querySelector('.sales-plot svg');
          const r = svg?.getBoundingClientRect();
          return r ? { x: r.x + r.width * 0.6, y: r.y + r.height * 0.5 } : null;
        });
        if (box) {
          await page.mouse.move(box.x, box.y);
          await sleep(300);
          await shot('v2-ventes-survol');
        }
        // 2026-11-18: the axis in dates, then one curve enlarged.
        await clickButton(/^Dates$/);
        await sleep(300);
        await shot('v3-ventes-dates');
        await clickButton(/^Tout$/);
        await sleep(300);
        await page.click('.sales-enlarge');
        await sleep(400);
        // The pointer at the far right: the tip must stay inside the window, with no scrollbar.
        const edge = await page.evaluate(() => {
          const r = document.querySelector('.sales-dialog .sales-plot svg')?.getBoundingClientRect();
          return r ? { x: r.right - 4, y: r.y + r.height * 0.5 } : null;
        });
        if (edge) await page.mouse.move(edge.x, edge.y);
        await sleep(300);
        const overflow = await page.evaluate(() => {
          const d = document.querySelector('.sales-dialog');
          return d ? d.scrollWidth - d.clientWidth : 0;
        });
        if (overflow > 0) console.log(`ATTENTION: la fenêtre agrandie déborde de ${overflow} px`);
        await shot('v4-ventes-agrandie');
        await clickButton(/^4 mois$/);
        await page.keyboard.press('Escape');
        // The map of where the participants come from, under the curves, one département hovered.
        await page.evaluate(() => document.querySelector('.origins')?.scrollIntoView({ block: 'start' }));
        await sleep(300);
        const dot = await page.evaluate(() => {
          const r = document.querySelector('.origins-dots circle')?.getBoundingClientRect();
          return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
        });
        if (dot) await page.mouse.move(dot.x, dot.y);
        await sleep(300);
        await shot('v5-ventes-carte');
        await clickButton(/non reconnue/).catch(() => {});
        await sleep(200);
        await page.evaluate(() => document.querySelector('.origins-lists')?.scrollIntoView({ block: 'center' }));
        await shot('v6-ventes-carte-listes');
        await clickButton(/^J-n$/);
      }
      if (want('budget')) {
        // Le Budget (2026-11-19): started from the button, then seeded in localStorage with two
        // tarifs, a few lines, pieces (a signed devis and its deposit, a costume advanced for
        // somebody, a ticket to class), two merch articles and a paid technician; every tab.
        await page.evaluate(() => [...document.querySelectorAll('.topbar .tabs .tab')].find((b) => (b.textContent || '').trim().startsWith('Compta'))?.click());
        await sleep(600);
        await clickButton(/^Démarrer le budget$/);
        await sleep(1500);
        await page.evaluate(() => {
          const all = JSON.parse(localStorage.getItem('aya-budget') || '{}');
          const key = Object.keys(all)[0];
          const rows = all[key];
          const add = (kind, data) => rows.push({ kind, item_id: data.id || 'main', data, sort_order: data.sort || 0 });
          const tarifs = [
            { id: 'T1', label: 'Loto + concert', price: 40, carton: 5, loto: true, concert: true, saleNames: ['Pass Complet'], ratio: 0.6, sort: 0 },
            { id: 'T2', label: 'Concert seul', price: 33, carton: 0, loto: false, concert: true, saleNames: ['Pass Soirée'], ratio: 0.3, sort: 1 },
          ];
          tarifs.forEach((t) => add('tarif', t));
          for (const r of rows.filter((x) => x.kind === 'scenario')) {
            const q = { pess: [900, 300], real: [1150, 450], sold: [1300, 560] }[r.data.id];
            if (q) r.data.h.q = { T1: q[0], T2: q[1] };
          }
          tarifs.forEach((t, i) => add('line', { id: `LT${i}`, side: 'p', poste: 'billet', compte: '706', label: `Billetterie ${t.label}`, mode: 'scen', scen: `tarif:${t.id}`, amount: 0, ref: i ? 15000 : 48000, marg: null, note: '', sort: 100 + i }));
          const L = (id, poste, compte, label, amount) => add('line', { id, side: 'c', poste, compte, label, mode: 'fixe', amount, ref: amount, marg: null, note: '', sort: 200 + rows.length });
          L('LS', 'lieu', '613', 'Location de la salle', 6000);
          // 2026-12-05: a line's note shows on its row.
          rows[rows.length - 1].data.note = 'Convention signée, acompte de 30 % versé';
          L('LSON', 'tech', '613', 'Location son', 3000);
          L('LLUM', 'tech', '613', 'Location lumière', 4000);
          L('LFOU', 'fourn', '606', 'Fournitures pour équipement', 2500);
          L('LCOS', 'anim', '606', 'Costumes des animations', 500);
          L('LSEC', 'secu', '622', 'Sécurité', 2000);
          add('line', { id: 'LSUB', side: 'p', poste: 'subv', compte: '74', label: 'Aide à l’emploi (demandée)', mode: 'fixe', amount: 2500, ref: 2500, marg: null, note: '', demande: true, sort: 300 });
          add('line', { id: 'LPART', side: 'p', poste: 'part', compte: '706', label: 'Emplacement food truck', mode: 'fixe', amount: 1200, ref: 1200, marg: null, note: '', sort: 301 });
          add('encaissement', { id: 'E1', lineId: 'LPART', date: '2026-11-10', amount: 500, label: 'Acompte du food truck', method: 'Virement', ref: 'V-12', sort: 0 });
          add('piece', { id: 'P1', lineId: 'LS', k: 'devis', name: 'Convention de location', amount: 6000, date: '2026-09-20', state: 'signe' });
          add('piece', { id: 'P2', lineId: 'LS', k: 'facture', name: 'Acompte 30 %', amount: 1800, date: '2026-10-01', due: '2026-10-15', paid: true, final: false, devisId: 'P1', num: 'LT6L001', jtype: 'facture', jstate: 'papier', paperNum: '12', payer: 'asso', method: 'Virement', paidAt: '2026-10-09', payRef: '120' });
          add('piece', { id: 'P3', lineId: 'LSON', k: 'devis', name: 'Devis sono', amount: 3000, date: '2026-11-08', state: 'recu' });
          add('piece', { id: 'P4', lineId: 'LCOS', k: 'facture', name: 'Costume', amount: 48.15, date: '2026-09-05', num: 'LT6AE001', jtype: 'ticket', jstate: 'recu', payer: 'Alex', forWhom: 'Robin', categories: ['Costumes et accessoires', 'Défraiements'], link: 'https://example.org/costume', order: 'livraison', reimb: { state: 'a' }, paid: true });
          add('piece', { id: 'P6', lineId: 'LFOU', k: 'facture', name: 'Gaffer', amount: 64, date: '2026-10-20', num: 'LT6F001', jtype: 'facture', jstate: 'attente', payer: 'Alex', categories: ['Défraiements'], order: 'acommander', reimb: { state: 'fait', date: '2026-11-02', method: 'Virement', ref: 'V-77', ndf: 'NDF-LT6-ALEX-1' }, paid: true });
          add('piece', { id: 'P5', lineId: null, k: 'facture', name: 'Piles pour les micros', categories: ['Alimentation', 'Transport et carburant', 'Fournitures', 'Costumes/accessoires'], amount: 12.5, date: '2026-11-17', jtype: 'ticket', jstate: 'recu', payer: 'Charlie', reimb: { state: 'a' }, paid: true });
          // 2026-12-04: paid by card after the last statement, so « À pointer » shows it; a revenue on an
          // empty scenario figure, so its atterrissage falls back on the reference.
          add('piece', { id: 'P7', lineId: 'LFOU', k: 'facture', name: 'Rallonges', amount: 36.9, date: '2026-12-01', num: 'LT6F002', jtype: 'ticket', jstate: 'recu', payer: 'asso', method: 'CB', paid: true, paidAt: '2026-12-01' });
          // 2026-12-05: one line per artists' cost for every act, a piece naming its act and one naming none.
          const tr = rows.find((r) => r.kind === 'line' && r.data.link?.source === 'artistes-transport');
          add('artist', { id: 'kaira', mode: 'cession', asked: 0, negos: [], cession: 800, acomptePct: 0, contract: 'signe', cachet: 0, cachets: 1, hotel: 120, hotelNote: '', transportExtra: 150, travelIncluded: true, techHire: 0, other: 0, note: '' });
          if (tr) {
            add('piece', { id: 'P8', lineId: tr.data.id, k: 'facture', name: 'Billets de train', amount: 162, date: '2026-11-20', num: 'LT6A001', jtype: 'facture', jstate: 'recu', payer: 'asso', paid: true, artistKey: 'kaira' });
            add('piece', { id: 'P9', lineId: tr.data.id, k: 'facture', name: 'Taxis de la soirée', amount: 45, date: '2026-11-21', num: 'LT6A002', jtype: 'ticket', jstate: 'recu', payer: 'asso', paid: true });
          }
          add('line', { id: 'LREF', side: 'p', poste: 'barp', compte: '707', label: 'Vestiaire', mode: 'scen', scen: 'tarif:aucun', amount: 0, ref: 400, marg: null, note: '', sort: 90 });
          add('merch', { id: 'M1', name: 'Banane', ordered: 33, totalCost: 354.15, price: 20, given: 0, givenNote: '', stockEnd: null, sort: 0 });
          add('merch', { id: 'M2', name: 'Porte-briquet', ordered: 100, totalCost: 317, price: 5, given: 30, givenNote: 'lots du loto', stockEnd: null, sort: 1 });
          add('staff', { id: 'S1', pole: 'tech', name: 'Technicien test', role: 'Son', profil: 'tech', items: [{ unit: 'jour', qty: 4, tarif: 120 }], basis: 'net', status: 'signe', note: '', sort: 0 });
          // Lots du loto (2026-11-21): one partie with a budget, a donation, a purchase, a cancelled one, a request.
          add('lot_partie', { id: 'LP1', name: 'Partie 1 - Disco', chapter: 'Chapitre 1', budget: 150, sort: 0 });
          add('lot_partie', { id: 'LP2', name: 'Partie 2 - Punk', chapter: 'Chapitre 2', budget: null, sort: 1 });
          add('lot_gain', { id: 'LG1', partieId: 'LP1', name: 'Quine', ref: '1Disco', maxValue: 100, sort: 0 });
          add('lot_gain', { id: 'LG2', partieId: 'LP1', name: 'Carton plein', ref: '3Disco', maxValue: 300, sort: 1 });
          add('lot_gain', { id: 'LG3', partieId: 'LP2', name: 'Quine', ref: '1Punk', maxValue: 150, sort: 2 });
          add('lot', { id: 'LO1', gainId: 'LG1', name: '2 pass festival', qty: 1, value: 90, cost: 0, source: 'don', supplier: 'Festival test', state: 'recu', num: '', remark: '', sort: 0 });
          add('lot', { id: 'LO2', gainId: 'LG2', name: 'Platine vinyle', qty: 1, value: 129, cost: 129, source: 'achat', supplier: '', state: 'recu', num: 'LT6LOT001', remark: '', sort: 1 });
          add('lot', { id: 'LO3', gainId: 'LG2', name: 'Machine à fumée', qty: 1, value: 40, cost: 39.9, source: 'achat', supplier: '', state: 'commande', num: '', remark: '', sort: 2 });
          add('lot', { id: 'LO4', gainId: 'LG2', name: 'Hélium', qty: 1, value: 20, cost: 25.98, source: 'achat', supplier: '', state: 'annule', num: '', remark: 'Annulé par le fournisseur', sort: 3 });
          add('lot_ask', { id: 'LA1', donor: 'Festival test', what: '2 pass', contact: '', state: 'accorde', sent: '2026-10-02', value: 90, note: '', sort: 0 });
          add('lot_ask', { id: 'LA2', donor: 'Parc de loisirs', what: '', contact: '', state: 'envoye', sent: '2026-11-03', value: null, note: 'Lot sensation forte', sort: 1 });
          // A reference kept earlier (2026-12-05), with a line deleted since: the Prévisionnels tab.
          add('reference', { id: 'R1', name: 'Prévisionnel V1', at: '2026-10-01T12:00:00.000Z', sort: 0, lines: [
            { id: 'LS', label: 'Location de la salle', side: 'c', poste: 'lieu', ref: 5500 },
            { id: 'LSON', label: 'Location son', side: 'c', poste: 'tech', ref: 2500 },
            { id: 'LOLD', label: 'Groupe électrogène', side: 'c', poste: 'tech', ref: 800 },
            { id: 'LT0', label: 'Billetterie', side: 'p', poste: 'billet', ref: 45000 },
          ] });
          const pole = rows.find((r) => r.kind === 'staff_pole' && r.data.id === 'tech');
          if (pole) pole.data.expected = 4;
          const set = rows.find((r) => r.kind === 'settings');
          set.data.soldeDepart = 8000;
          localStorage.setItem('aya-budget', JSON.stringify(all));
        });
        const sub = async (name) => {
          await page.evaluate((n) => [...document.querySelectorAll('.subtabs .tab')].find((b) => (b.textContent || '').trim() === n)?.click(), name);
          await sleep(900);
        };
        const names = ['Synthèse', 'Budget', 'Staff', 'Contrats artistes', 'Merch', 'Lots du loto', 'Trésorerie', 'Scénarios', 'Soir J', 'Bilan', 'Paramètres'];
        // Leave and come back so the screen reads the seeded copy.
        await sub('Budget');
        await sub('Synthèse');
        for (const [i, n] of names.entries()) {
          await sub(n);
          if (n === 'Budget') {
            await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Déplier les pièces')?.click());
            await sleep(300);
          }
          await tall(`b${String(i).padStart(2, '0')}-${n.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()}`);
        }
        const unfoldAll = async () => {
          await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Déplier les pièces')?.click());
          await sleep(300);
        };
        await sub('Budget');
        await unfoldAll();
        // The columns chosen by the reader (2026-11-21): the editing mode open.
        await page.evaluate(() => document.querySelector('.bud-colh-btn button')?.click());
        await sleep(300);
        await shot('b19-colonnes');
        await page.evaluate(() => document.querySelector('.bud-colh-btn button')?.click());
        await sleep(200);
        await clickButton(/^Regrouper$/);
        await sleep(600);
        await unfoldAll();
        await page.evaluate(() => [...document.querySelectorAll('.bud-seg button')].find((b) => (b.textContent || '').includes('Recettes'))?.click());
        await sleep(300);
        await tall('b18-recettes-regroupees');
        await page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Vestiaire/.test(r.textContent || ''))?.querySelector('.bud-edit')?.click());
        await sleep(500);
        await shot('b18b-recette-sur-reference');
        await page.keyboard.press('Escape');
        await sleep(200);
        await sub('Prévisionnels');
        await tall('b40-previsionnels');
        await sub('Budget');
        await page.evaluate(() => [...document.querySelectorAll('.bud-seg button')].find((b) => (b.textContent || '').trim() === 'Tout')?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Location de la salle/.test(r.textContent || ''))?.querySelector('.bud-edit')?.click());
        await sleep(500);
        await shot('b20-fiche-ligne');
        await page.keyboard.press('Escape');
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Déplier les lignes')?.click());
        await sleep(300);
        await unfoldAll();
        await tall('b20a-artistes-par-acte');
        await page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Transport des artistes/.test(r.textContent || ''))?.querySelector('.bud-edit')?.click());
        await sleep(500);
        await shot('b20b-fiche-transport-artistes');
        await page.keyboard.press('Escape');
        await page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Repas des bénévoles/.test(r.textContent || ''))?.querySelector('.bud-edit')?.click());
        await sleep(500);
        await shot('b21-fiche-liee');
        await page.keyboard.press('Escape');
        await sub('Staff');
        await page.evaluate(() => [...document.querySelectorAll('.bud-table tr.is-click')].find((r) => /Technicien test/.test(r.textContent || ''))?.click());
        await sleep(500);
        await shot('b22-fiche-staff');
        await page.keyboard.press('Escape');
        await sub('Budget');
        await unfoldAll();
        await page.evaluate(() => [...document.querySelectorAll('.bud-subtable tr.is-click')].find((r) => /Costume/.test(r.textContent || ''))?.click());
        await sleep(500);
        await shot('b23-fiche-piece');
        // Annuler in Compta (2026-11-21): change the amount in the fiche, undo, read the row back.
        const priceOf = () => page.evaluate(() => [...document.querySelectorAll('.bud-subtable tr.is-click')].find((r) => /Costume/.test(r.textContent || ''))?.lastElementChild?.textContent?.trim());
        const before = await priceOf();
        await page.evaluate(() => {
          const input = document.querySelector('.bud-drawer .bud-kv input');
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          input.focus();
          set.call(input, '999');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.blur();
        });
        await sleep(400);
        const changed = await priceOf();
        await page.evaluate(() => [...document.querySelectorAll('.topbar-right button')].find((b) => (b.getAttribute('title') || '').startsWith('Annuler'))?.click());
        await sleep(800);
        const undone = await priceOf();
        console.log('annuler dans Compta :', before, '->', changed, '->', undone);
        if (undone !== before || changed === before) throw new Error('Annuler ne remet pas le montant');
        await clickButton(/^Mettre à la corbeille$/);
        await sleep(500);
        await tall('b24-corbeille');
        // Notes de frais (2026-11-21, reported bug): « Remboursée » then Annuler must bring it back to « à rembourser ».
        const ndfState = () =>
          page.evaluate(() => {
            const card = [...document.querySelectorAll('.screen-card')].find((c) => /Notes de frais/.test(c.querySelector('.bud-toolbar')?.textContent || ''));
            return card?.querySelector('.bud-toolbar')?.textContent?.replace(/\s+/g, ' ').trim();
          });
        await page.evaluate(() => [...document.querySelectorAll('.bud-toolbar')].find((t) => /Notes de frais/.test(t.textContent || ''))?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Faire la note de frais')?.click());
        await sleep(500);
        const ndfMade = await ndfState();
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Remboursée')?.click());
        await sleep(500);
        const ndfPaid = await ndfState();
        const undoTitle = await page.evaluate(() => [...document.querySelectorAll('.topbar-right button')].find((b) => (b.getAttribute('title') || '').startsWith('Annuler'))?.getAttribute('title'));
        await page.evaluate(() => [...document.querySelectorAll('.topbar-right button')].find((b) => (b.getAttribute('title') || '').startsWith('Annuler'))?.click());
        await sleep(800);
        const ndfUndone = await ndfState();
        console.log('note de frais :', ndfMade, '->', ndfPaid, '->', undoTitle, '->', ndfUndone);
        if (ndfUndone !== ndfMade) throw new Error('Annuler ne remet pas la note de frais à rembourser');
        // Pas encore remboursée on the older one, then Supprimer la note: its expenses back to « à faire ».
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Remboursées (1)')?.click());
        await sleep(300);
        await tall('b26-notes-de-frais');
        // 2026-11-22: the NDF of a payment chip shows that note alone, « Vue filtrée » brings the others back.
        await page.evaluate(() => document.querySelector('.bud-ndf-link')?.click());
        await sleep(600);
        const focusChip = await page.evaluate(() => [...document.querySelectorAll('button.chip')].find((b) => /^Vue filtrée/.test((b.textContent || '').trim()))?.textContent?.trim());
        console.log('note de frais ciblée :', focusChip);
        if (!focusChip) throw new Error('Le lien NDF n’ouvre pas la note de frais filtrée');
        await shot('b27-ndf-filtree');
        await page.evaluate(() => [...document.querySelectorAll('button.chip')].find((b) => /^Vue filtrée/.test((b.textContent || '').trim()))?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Pas encore remboursée')?.click());
        await sleep(500);
        const ndfUnpaid = await ndfState();
        page.once('dialog', (d) => d.accept());
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Supprimer la note')?.click());
        await sleep(600);
        const ndfDeleted = await ndfState();
        console.log('note de frais :', ndfUnpaid, '->', ndfDeleted);
        if (!/2 à rembourser/.test(ndfUnpaid || '') || !/1 à faire/.test(ndfDeleted || '')) throw new Error('Pas encore remboursée ou Supprimer la note ne fait pas ce qu’il faut');
        // 2026-11-22: the quick-entry row of an unfolded line adds a ticket on Entrée, without a fiche.
        const costumes = () => page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Costumes des animations/.test(r.textContent || ''))?.querySelector('.bud-lab > .bud-faint')?.textContent?.trim() ?? '0');
        const quickBefore = await costumes();
        // The « + » of the line, then « saisie rapide »: the row opens on that line only.
        await page.evaluate(() => [...document.querySelectorAll(".bud-table tr.bud-line")].find((r) => /Costumes des animations/.test(r.textContent || ""))?.querySelector(".bud-plus")?.click());
        await sleep(200);
        await page.evaluate(() => [...document.querySelectorAll(".bud-pop button")].find((b) => /saisie rapide/.test(b.textContent || ""))?.click());
        await sleep(400);
        const quickRows = await page.evaluate(() => document.querySelectorAll(".bud-quickrow").length);
        if (quickRows !== 1) throw new Error(`Une seule saisie rapide attendue, ${quickRows} affichées`);
        const quick = await page.evaluateHandle(() => {
          const row = [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Costumes des animations/.test(r.textContent || ''));
          return document.querySelector(".bud-quickrow .bud-quick-name");
        });
        await quick.click();
        await page.keyboard.type('Perruque');
        await page.keyboard.press('Tab');
        await page.keyboard.type('12,50');
        await page.keyboard.press('Enter');
        await sleep(600);
        const quickAfter = await costumes();
        console.log("saisie rapide :", quickBefore, "->", quickAfter);
        if (Number(quickAfter) !== Number(quickBefore) + 1) throw new Error('La saisie rapide n’ajoute pas la pièce');
        await shot('b28-saisie-rapide');
        // 2026-11-22: « Ligne terminée » from the « + »: the line lands on what was invoiced.
        const costLand = () => page.evaluate(() => [...document.querySelectorAll('.bud-table tr.bud-line')].find((r) => /Costumes des animations/.test(r.textContent || ''))?.textContent ?? '');
        const beforeDone = await costLand();
        await page.evaluate(() => [...document.querySelectorAll(".bud-table tr.bud-line")].find((r) => /Costumes des animations/.test(r.textContent || ""))?.querySelector(".bud-plus")?.click());
        await sleep(200);
        await shot('b31-menu-terminee');
        await page.evaluate(() => [...document.querySelectorAll(".bud-pop button")].find((b) => /Ligne terminée/.test(b.textContent || ""))?.click());
        await sleep(600);
        const afterDone = await costLand();
        console.log('ligne terminée :', beforeDone, '->', afterDone);
        if (!/terminée/.test(afterDone) || afterDone === beforeDone) throw new Error('« Ligne terminée » ne marque pas la ligne');
        await shot('b32-ligne-terminee');
        // Folded to the postes: the overview on one screen.
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Replier les lignes')?.click());
        await sleep(300);
        await tall('b29-replie');
        // Scrolled: the column header and the poste being read stay on screen.
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Déplier les pièces')?.click());
        await sleep(300);
        await page.evaluate(() => document.querySelector('.bud-body')?.scrollBy(0, 1400));
        await sleep(300);
        await shot('b30-entete-fixe');
        await page.evaluate(() => document.querySelector('.bud-body')?.scrollTo(0, 0));
        await sub('Scénarios');
        await page.evaluate(() => [...document.querySelectorAll('.bud-link')].find((b) => /^Loto . concert/.test(b.textContent || ''))?.click());
        await sleep(500);
        await tall('b25-tarif');
        // La compta de l'association (2026-11-22): invented accounts and lines against the budget
        // seeded above: a facture paid by transfer, a reimbursement, a receipt, a transfer between
        // two accounts, salaries of another project (one month already classified), lines to class.
        const eventId = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('aya-budget') || '{}'))[0]);
        await page.evaluate((ev) => {
          const rows = [];
          const put = (kind, data, eventIdOf = null) => rows.push({ kind, item_id: data.id, data, event_id: eventIdOf });
          put('account', { id: 'BA1', name: 'Compte événements', number: '00000000101', kind: 'courant', bank: 'Banque test', sort: 0 });
          put('account', { id: 'BA2', name: 'Livret', number: '00000000102', kind: 'livret', bank: 'Banque test', sort: 1 });
          put('statement', { id: 'ST1', accountId: 'BA1', from: '2026-08-31', to: '2026-11-30', opening: 3000, closing: 1600, lineCount: 11, fileName: 'releve.pdf', importedAt: '2026-11-22', sort: 0 });
          put('statement', { id: 'ST2', accountId: 'BA2', from: '2026-08-31', to: '2026-11-30', opening: 10000, closing: 11000, lineCount: 1, fileName: 'livret.pdf', importedAt: '2026-11-22', sort: 1 });
          put('project', { id: 'PRF', name: 'Fonctionnement de l’association', sort: 0 });
          put('project', { id: 'PRX', name: 'Projet X', sort: 1 });
          // Étape 2: the prévu of the association's own projects for 2026.
          put('plan_line', { id: 'PL1', projectId: 'PRF', year: '2026', side: 'c', label: 'Frais bancaires', amount: 150, sort: 0 });
          put('plan_line', { id: 'PL2', projectId: 'PRF', year: '2026', side: 'c', label: 'Assurance', amount: 400, sort: 1 });
          put('plan_line', { id: 'PL3', projectId: 'PRF', year: '2026', side: 'p', label: 'Cotisations', amount: 600, sort: 2 });
          put('plan_line', { id: 'PL4', projectId: 'PRX', year: '2026', side: 'c', label: 'Salaires', amount: 1200, sort: 3 });
          let n = 0;
          const L = (account, date, amount, label, detail = '', assign = null, proofs = undefined) => put('bank_line', { id: `BL${++n}`, accountId: account, statementId: account === 'BA1' ? 'ST1' : 'ST2', date, valueDate: date, label, detail, amount, fp: `fp${n}`, assign, proofs, sort: n });
          L('BA1', '2026-08-31', -120, 'VIR SALAIRE PROJET X AOUT 2026', '', { k: 'project', projectId: 'PRX' });
          L('BA1', '2026-09-07', -1000, 'VIR FOND PROD');
          L('BA2', '2026-09-07', 1000, 'FOND PROD');
          L('BA1', '2026-09-15', 171, 'VIR AGENCE AIDE', 'AGENCE COMPTABLE · AIDE A L EMPLOI');
          L('BA1', '2026-09-20', -21.54, 'PAIEMENT CB 0209 PARIS', 'LEBONCOIN CARTE 0000');
          L('BA1', '2026-09-30', -120, 'VIR SALAIRE PROJET X SEPT 2026');
          L('BA1', '2026-09-30', -120, 'VIR SALAIRE PROJET X SEPT 2026');
          L('BA1', '2026-09-30', -80.5, 'VIR SALAIRE PROJET X SEPT 2026');
          L('BA1', '2026-10-09', -1800, 'VIR LOCATION SALLE ACOMPTE');
          L('BA1', '2026-10-31', -12.3, 'FRAIS TENUE DE COMPTE', '', { k: 'project', projectId: 'PRF', planLineId: 'PL1' }, ['PRF/BL10/releve-frais.pdf']);
          L('BA1', '2026-11-02', -64, 'VIR NDFALEX FOURNITURE');
          L('BA1', '2026-11-12', 500, 'VIR FOOD TRUCK ACOMPTE');
          localStorage.setItem('aya-compta', JSON.stringify(rows));
        }, eventId);
        await page.evaluate(() => document.querySelector('.topbar-menu button[aria-haspopup]')?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.topbar-menu [role=menuitem]')].find((b) => /Compta de l.association/.test(b.textContent || ''))?.click());
        await sleep(1500);
        await tall('c01-compta-synthese');
        const comptaTab = async (label) => {
          await page.evaluate((l) => [...document.querySelectorAll('.topbar .tabs .tab')].find((b) => (b.textContent || '').trim().startsWith(l))?.click(), label);
          await sleep(700);
        };
        await comptaTab('Banque');
        const sureCount = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^Valider les \d+ sûres$/.test((b.textContent || '').trim()))?.textContent?.trim());
        console.log('compta :', sureCount);
        if (sureCount !== 'Valider les 4 sûres') throw new Error('Rapprochement : 4 propositions sûres attendues, lu ' + sureCount);
        await tall('c02-compta-rapprochement');
        // The hand-made match of the card payment.
        await page.evaluate(() => [...document.querySelectorAll('.compta-lines tr')].find((r) => /PAIEMENT CB/.test(r.textContent || ''))?.querySelectorAll('.compta-acts button').forEach((b) => (b.textContent || '').trim() === 'Pièce…' && b.click()));
        await sleep(500);
        await shot('c03-compta-a-la-main');
        await page.evaluate(() => [...document.querySelectorAll('.compta-editor button')].find((b) => (b.textContent || '').trim() === 'Fermer')?.click());
        await clickButton(/^Valider les 4 sûres$/);
        await sleep(1200);
        const budgetAfter = await page.evaluate(() => {
          const all = JSON.parse(localStorage.getItem('aya-budget') || '{}');
          const rows = all[Object.keys(all)[0]];
          const p2 = rows.find((r) => r.kind === 'piece' && r.item_id === 'P2')?.data;
          const e1 = rows.find((r) => r.kind === 'encaissement' && r.item_id === 'E1')?.data;
          const lines = JSON.parse(localStorage.getItem('aya-compta') || '[]').filter((r) => r.kind === 'bank_line');
          return { p2: !!p2?.bank, e1: !!e1?.bank, done: lines.filter((r) => r.data.assign).length, withEvent: lines.filter((r) => r.event_id).length };
        });
        console.log('compta après validation :', JSON.stringify(budgetAfter));
        if (!budgetAfter.p2 || !budgetAfter.e1 || budgetAfter.done !== 7 || budgetAfter.withEvent !== 3) throw new Error('Valider les sûres ne pointe pas les pièces ou les lignes attendues');
        await page.evaluate(() => [...document.querySelectorAll('.bud-toolbar.is-click')].find((t) => /Rapprochées/.test(t.textContent || ''))?.click());
        await sleep(300);
        await tall('c04-compta-apres-validation');
        await comptaTab('Synthèse');
        await tall('c05-compta-synthese-apres');
        await comptaTab('Projets');
        await tall('c06-compta-projets');
        await comptaTab('Membres');
        await shot('c07-compta-membres');
        await comptaTab('Prévu / réalisé');
        await page.evaluate(() => [...document.querySelectorAll('.bud-seg button')].find((b) => (b.textContent || '').trim() === '2026')?.click());
        await sleep(300);
        await page.evaluate(() => [...document.querySelectorAll('.compta-plan tr.is-click')].find((r) => /Fonctionnement/.test(r.textContent || ''))?.click());
        await sleep(400);
        const planTotal = await page.evaluate(() => document.querySelector('.compta-plan tfoot')?.textContent || '');
        console.log('prévu / réalisé :', planTotal.replace(/\s+/g, ' ').trim());
        if (!/2\s?350,00/.test(planTotal)) throw new Error('Prévu / réalisé : 2 350,00 € de dépenses prévues attendues');
        await tall('c09-compta-prevu-realise');
        // Étape 3 (2026-11-24): the books. A code typed on a line, a line cut in two, a cash box line.
        await comptaTab('Écritures');
        await page.evaluate(() => {
          const set = (el, v) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const row = [...document.querySelectorAll('.compta-books tbody tr')].find((r) => /FOND PROD/.test(r.textContent || ''));
          const code = row?.querySelector('.compta-code input');
          if (code) {
            set(code, '5121');
            code.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
            code.blur();
          }
        });
        await sleep(600);
        await tall('c10-compta-ecritures');
        // La pièce interne (2026-11-24): a cash expense with no receipt, on a bon de caisse, still in the result.
        if (!(await page.$('.compta-cash'))) {
          await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /\+ Compte de caisse/.test(b.textContent || ''))?.click());
          await sleep(700);
        }
        const hasCash = await page.evaluate(() => {
          const box = document.querySelector('.compta-cash');
          if (!box) return false;
          const set = (el, v) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const inputs = [...box.querySelectorAll('input')];
          set(inputs.find((i) => /Libellé/.test(i.placeholder)), 'Fleurs du marché pour la scène');
          set(inputs.find((i) => /entrée/.test(i.placeholder)), '-15');
          [...box.querySelectorAll('label')].find((l) => /sans justificatif/.test(l.textContent || ''))?.querySelector('input')?.click();
          return true;
        });
        if (hasCash) {
          // The code commits on blur, as when somebody types it and moves on.
          await page.click('.compta-cash .compta-code input', { clickCount: 3 });
          await page.keyboard.type('606');
          await page.keyboard.press('Tab');
          await sleep(300);
          await page.evaluate(() => [...document.querySelectorAll('.compta-cash button')].find((b) => /Ajouter/.test(b.textContent || ''))?.click());
          await sleep(700);
          const fill = async (placeholder, text) => {
            const el = await page.$(`.bud-internal input[placeholder^="${placeholder}"]`);
            if (!el) throw new Error(`Bon de caisse : champ « ${placeholder} » introuvable`);
            await el.click();
            await page.keyboard.type(text);
            await page.keyboard.press('Tab');
            await sleep(400);
          };
          await fill('marché', 'vendeur du marché sans ticket');
          await fill('prénom', 'Alex Exemple');
          await fill('un deuxième', 'Alex Exemple');
          const same = await page.evaluate(() => document.querySelector('.bud-internal .chip')?.textContent || '');
          if (!/autre que la personne/.test(same)) throw new Error(`Bon de caisse : le même nom devrait être refusé, lu « ${same} »`);
          const v = await page.$('.bud-internal input[placeholder^="un deuxième"]');
          await v.click({ clickCount: 3 });
          await page.keyboard.type('Sam Exemple');
          await page.keyboard.press('Tab');
          await sleep(500);
          const ok = await page.evaluate(() => document.querySelector('.bud-internal .chip')?.textContent || '');
          console.log('bon de caisse :', ok);
          if (!/Bon validé/.test(ok)) throw new Error('Bon de caisse : validé attendu');
          await tall('c10b-compta-bon-de-caisse');
        }
        await comptaTab('Résultat');
        if (hasCash) {
          const note = await page.evaluate(() => [...document.querySelectorAll('.bud-note')].map((n) => n.textContent || '').find((t) => /pièce interne/.test(t)) || '');
          console.log('résultat, pièce interne :', note.replace(/\s+/g, ' ').trim());
          if (!/15,00/.test(note)) throw new Error('Résultat : « dont 15,00 € sur pièce interne » attendu');
        }
        await tall('c11-compta-resultat');
        await comptaTab('Trésorerie');
        await tall('c12-compta-tresorerie');
        await comptaTab('Plan comptable');
        // Two projects that are one (2026-11-24): the first gets the second's name as its code,
        // the second shows up as a twin, « Tout fusionner » moves it into the first.
        const twin = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('.compta-codes tbody tr')].filter((r) => r.querySelector('select'));
          const name = rows[1]?.children[1]?.textContent?.trim() || '';
          const input = rows[0]?.querySelector('input');
          if (!name || !input) return '';
          input.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
          input.blur();
          return name;
        });
        await sleep(600);
        const dupNote = await page.evaluate(() => document.querySelector('.compta-codes .bud-note')?.textContent || '');
        console.log('projets en double :', dupNote.replace(/\s+/g, ' ').trim().slice(0, 120));
        if (!twin || !/en double/.test(dupNote)) throw new Error('Plan comptable : un projet en double attendu');
        await tall('c13-compta-plan-comptable');
        await page.evaluate(() => {
          window.confirm = () => true;
          [...document.querySelectorAll('.compta-codes button')].find((b) => /Tout fusionner/.test(b.textContent || ''))?.click();
        });
        await sleep(800);
        if (await page.evaluate(() => !!document.querySelector('.compta-codes .bud-note'))) throw new Error('Plan comptable : la fusion n’a pas eu lieu');
        await tall('c13b-compta-plan-comptable-fusion');
        await comptaTab('Sauvegardes');
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Sauvegarder maintenant/.test(b.textContent || ''))?.click());
        await sleep(800);
        const saved = await page.evaluate(() => document.querySelectorAll('.savepoints tbody tr').length);
        console.log('sauvegardes de la compta :', saved);
        await tall('c14-compta-sauvegardes');
        // An optional check of the PDF reader in the browser (worker, chunks) on a real statement,
        // REAL_PDF=<path>: counts only, nothing imported, nothing shot.
        if (process.env.REAL_PDF) {
          await comptaTab('Banque');
          const input = await page.$('input[type=file][accept="application/pdf"]');
          await input.uploadFile(process.env.REAL_PDF);
          await sleep(4000);
          const read = await page.evaluate(() => [...document.querySelectorAll('.screen-card')].find((c) => /Relevés lus/.test(c.textContent || ''))?.innerText || '');
          console.log('relevé réel lu dans le navigateur :', /soldes vérifiés/.test(read) ? 'oui, soldes vérifiés' : 'NON');
          if (!/soldes vérifiés/.test(read)) throw new Error('Le relevé réel ne se lit pas dans le navigateur');
          await clickButton(/^Annuler$/);
        }
        await clickButton(/^← Revenir à/);
        await sleep(800);
        await sub('Trésorerie');
        await tall('c08-tresorerie-evenement');
        await page.evaluate(() => localStorage.removeItem('aya-compta'));
      }
      if (want('invites')) {
        // Personnes > Invités (2026-11-17): the types with what each gives, the guests by type; then
        // a new guest's fiche with the catering, two services ticked, and the Catering showing them.
        await tab('Invités');
        await sleep(500);
        await tall('i1-invites');
        await clickButton(/^Ajouter un invité$/);
        await sleep(800);
        await page.evaluate(() => {
          const boxes = [...document.querySelectorAll('.guest-meal-box input')];
          boxes.slice(0, 2).forEach((b) => b.click());
        });
        await sleep(400);
        await page.evaluate(() => document.querySelector('.guest-meals')?.scrollIntoView({ block: 'center' }));
        await shot('i2-fiche-invite-repas');
        await tab('Catering');
        await sleep(600);
        await page.evaluate(() => [...document.querySelectorAll('.catering-who')].find((td) => /Invité/.test(td.textContent || ''))?.scrollIntoView({ block: 'center' }));
        await shot('i3-catering-invite');
      }
      if (want('accueil')) {
        // Personnes > Accueil spécifique (2026-11-18), on the invented people of the fixture: both
        // lists, the settings with the pole Entrée ticked, the mail window for two people, then the
        // Responsable of Entrée reading the list on their own page.
        await page.evaluate(() => localStorage.removeItem('aya-accueil-specifique'));
        await tab('Accueil spécifique');
        await sleep(600);
        await tall('a1-accueil');
        await page.evaluate(() => {
          document.querySelector('.special-settings')?.setAttribute('open', '');
          [...document.querySelectorAll('.special-checks label')].find((l) => l.textContent.trim() === 'Entrée')?.querySelector('input')?.click();
        });
        await sleep(400);
        await page.evaluate(() => document.querySelector('.special-settings')?.scrollIntoView({ block: 'start' }));
        await shot('a2-accueil-reglages');
        await page.evaluate(() => {
          const boxes = [...document.querySelectorAll('.special-list tbody input[type=checkbox]:not(:disabled)')];
          boxes.slice(-2).forEach((b) => b.click());
        });
        await sleep(200);
        await clickButton(/^Écrire aux personnes cochées/);
        await sleep(300);
        await page.type('.dialog input[aria-label="Objet du message"]', 'Ton arrivée sur l’événement');
        await page.click('.dialog textarea', { clickCount: 3 });
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        await page.type('.dialog textarea', 'Bonjour {prenom}, viens dès 11h30 : une place t’attend près de l’entrée ({tarif}).');
        await sleep(200);
        await shot('a3-accueil-mail');
        await clickButton(/^Annuler$/);
        await page.setViewport({ width: 420, height: 900 });
        await page.goto(`${URL}?code=824B2MTJJ9VNKP`, { waitUntil: 'networkidle0' });
        await sleep(1200);
        await clickButton(/^Accueil spécifique$/);
        await sleep(300);
        await tall('a4-perso-accueil');
        await page.setViewport({ width: 1600, height: 1000 });
      }
      if (want('suppr-creneau')) {
        // Deleting a créneau (2026-11-19): select one, Suppr, the window naming who stands in it,
        // then « Supprimer ». Also a click beside the conduite no longer closes it.
        await tab('Grille');
        await sleep(600);
        const pick = async () => {
          const key = await page.evaluate(() => {
            const box = document.querySelector('.pole-group:not(.is-general) .lane-track .shift');
            box?.scrollIntoView({ block: 'center' });
            return box?.getAttribute('data-shift') || null;
          });
          await sleep(300);
          const box = await page.$(`[data-shift="${key}"]`);
          const r = await box.boundingBox();
          await page.mouse.click(r.x + r.width - 6, r.y + r.height - 4);
          await sleep(400);
          return key;
        };
        const key = await pick();
        await page.evaluate(() => document.querySelector('.conduite-pane-btn')?.click());
        await sleep(600);
        await page.mouse.click(8, 300);
        await sleep(300);
        console.log('conduite encore ouverte après un clic à côté :', await page.evaluate(() => !!document.querySelector('.conduite-dialog')));
        await clickButton(/^Fermer$/);
        await sleep(300);
        await pick();
        await page.keyboard.press('Delete');
        await sleep(400);
        await shot('d1-suppr-creneau-confirmation');
        await clickButton(/^Supprimer$/);
        await sleep(600);
        console.log('créneau supprimé :', key, await page.evaluate((k) => !document.querySelector(`[data-shift="${k}"]`), key));
        await shot('d2-suppr-creneau-fait');
      }

      if (want('multi')) {
        // Several boxes picked with Ctrl+clic, dragged together onto another créneau (2026-11-19).
        await tab('Grille');
        await sleep(600);
        const picked = await page.evaluate(() => {
          const lane = document.querySelector('.pole-group:not(.is-general) .lane-track');
          const keys = [...new Set([...lane.querySelectorAll('.shift .box[draggable="true"]')].map((b) => b.getAttribute('data-volunteer')))];
          lane.scrollIntoView({ block: 'center' });
          return keys.slice(0, 3);
        });
        await sleep(300);
        for (const v of picked) {
          const box = await page.$(`.pole-group:not(.is-general) .lane-track .box[data-volunteer="${v}"]`);
          await page.keyboard.down('Control');
          await box.click();
          await page.keyboard.up('Control');
          await sleep(150);
        }
        console.log('cases sélectionnées :', await page.evaluate(() => document.querySelectorAll('.box.is-multi').length));
        await shot('m1-multiselection');
        // Drag the first onto the last créneau of the same lane, through synthetic drag events.
        const moved = await page.evaluate(() => {
          const lane = document.querySelector('.pole-group:not(.is-general) .lane-track');
          const from = lane.querySelector('.box.is-multi');
          const shifts = [...lane.querySelectorAll('.shift')];
          const target = shifts[shifts.length - 1];
          const dt = new DataTransfer();
          const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
          fire(from, 'dragstart');
          return new Promise((resolve) =>
            setTimeout(() => {
              fire(target, 'dragenter');
              fire(target, 'dragover');
              fire(target, 'drop');
              fire(from, 'dragend');
              resolve(target.getAttribute('data-shift'));
            }, 200),
          );
        });
        await sleep(600);
        console.log('déposé sur', moved, ':', await page.evaluate(() => document.querySelector('.keynote, .key-note, [role="status"]')?.textContent ?? ''));
        await shot('m2-multiselection-deposee');
      }

      if (want('conduite')) {
        // La conduite (2026-11-17): the 📝 of a pole, its window with two tabs, a créneau's text from
        // the Info sélection pane, the 📝 then drawn on the créneau, and a bénévole of that créneau
        // reading it on their page.
        await tab('Grille');
        await sleep(600);
        await page.evaluate(() => document.querySelector('.pole-group-title .conduite-btn')?.click());
        await sleep(600);
        await page.click('.conduite-text');
        await page.keyboard.type('Accueil des bénévoles au bar à 17h30.');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Pense à ton gobelet et à ta bonne humeur.');
        await shot('c1-conduite-pole');
        await clickButton(/^Enregistrer$/);
        await sleep(600);
        // A créneau of the first pole, then its « 📝 Conduite » in the pane.
        const shiftKey = await page.evaluate(() => {
          const box = document.querySelector('.pole-group:not(.is-general) .lane-track .shift');
          box?.scrollIntoView({ block: 'center' });
          return box?.getAttribute('data-shift') || null;
        });
        await sleep(300);
        {
          const box = await page.$(`[data-shift="${shiftKey}"]`);
          const r = await box.boundingBox();
          await page.mouse.click(r.x + r.width - 6, r.y + r.height - 4);
        }
        await sleep(500);
        await page.evaluate(() => document.querySelector('.conduite-pane-btn')?.click());
        await sleep(600);
        await page.click('.conduite-text');
        await page.keyboard.type('Ouvrir la caisse, compter le fond de caisse.');
        await clickButton(/^Info Responsable/);
        await page.evaluate(() => [...document.querySelectorAll('.conduite-text')].find((el) => el.offsetParent !== null)?.focus());
        await page.keyboard.type('Le fond de caisse est dans le coffre, code au régisseur.');
        await shot('c2-conduite-creneau-responsable');
        await clickButton(/^Enregistrer$/);
        await sleep(600);
        await shot('c3-grille-avec-conduite');
        console.log('conduite créneau', shiftKey, await page.evaluate(() => document.querySelectorAll('.shift-conduite').length), 'marque(s) 📝');
        // A bénévole of that créneau, on a phone.
        const fixture = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8'));
        const fplan = fixture.plan || fixture;
        const onIt = fplan.assignments.find((a) => a.shiftKey === shiftKey);
        const who = onIt && fplan.volunteers.find((v) => v.key === onIt.volunteerKey);
        if (who) {
          await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
          await page.goto(`${URL}?code=${who.accessCode}`, { waitUntil: 'networkidle0' });
          await sleep(1500);
          await page.setViewport({ width: 390, height: await page.evaluate(() => Math.max(844, document.documentElement.scrollHeight)), isMobile: true, hasTouch: true });
          await sleep(300);
          await shot('c4-perso-avec-info');
          await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
          await page.evaluate(() => document.querySelector('.benevole-shift .perso-info-chip')?.click());
          await sleep(1500);
          await shot('c5-perso-info-ouverte');
          await page.setViewport({ width: 1600, height: 1000 });
        } else {
          console.log('conduite: personne sur', shiftKey);
        }
      }
      if (want('perso')) {
        // La page personnelle (2026-10-26): Réglages > Infos pratiques, then a phone: the fiche with
        // its orange photo line, the three tabs, the timeline, and the same timeline sideways.
        await tab('Réglages');
        await page.evaluate(() => {
          const card = document.querySelector('.setup-practical');
          card?.querySelector('button')?.click();
          card?.scrollIntoView();
        });
        await sleep(400);
        await tall('125-reglages-pratique');
        // A bénévole placed on the event and on the montage, read from the fixture itself: its
        // codes change whenever the fixtures are generated again.
        const fixture = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'public', 'fixtures', 'balanced_phases.json'), 'utf8'));
        const fplan = fixture.plan || fixture;
        const placed = new Set(fplan.assignments.map((a) => a.volunteerKey));
        const onMontage = new Set(fplan.montage.assignments.filter((a) => a.personKind === 'benevole').map((a) => a.personKey));
        const someone = fplan.volunteers.find((v) => placed.has(v.key) && onMontage.has(v.key)) || fplan.volunteers.find((v) => placed.has(v.key));
        const phone = async (name) => {
          const height = await page.evaluate(() => Math.max(844, document.documentElement.scrollHeight));
          await page.setViewport({ width: 390, height, isMobile: true, hasTouch: true });
          await sleep(300);
          await shot(name);
          await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
        };
        await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
        await page.goto(`${URL}?code=${someone.accessCode}`, { waitUntil: 'networkidle0' });
        await sleep(1200);
        await phone('126-perso-resume');
        await clickButton(/^Pratique$/);
        await sleep(300);
        await phone('127-perso-pratique');
        await clickButton(/^Info perso$/);
        await sleep(300);
        await phone('128-perso-info');
        await clickButton(/^Vue Planning$/);
        await sleep(500);
        await phone('129-perso-planning');
        await page.evaluate(() => document.querySelector('.perso-item.is-mine')?.click());
        await sleep(300);
        await shot('130-perso-creneau');
        await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
        await page.keyboard.press('Escape').catch(() => {});
        await page.evaluate(() => document.querySelector('.perso-sheet-backdrop')?.click());
        await clickButton(/^Événement$/).catch(() => {});
        await sleep(400);
        await shot('131-perso-planning-paysage');
        // 2026-11-17: on a computer's window the same timeline runs across, as rows.
        // Leaving the phone emulation reloads the page, back on the fiche.
        await page.setViewport({ width: 1440, height: 800 });
        await sleep(1200);
        await clickButton(/^Vue Planning$/).catch(() => {});
        await sleep(400);
        await clickButton(/^Événement$/).catch(() => {});
        await sleep(400);
        await shot('131b-perso-planning-pc');
        // 2026-11-02: a Responsable's own page, the team of their pole, and « En charge » on the timeline.
        const role = fplan.leaderRoles.find((r) => r.start !== null && r.end !== null && fplan.organisers.some((o) => o.key === r.organiserKey && o.accessCode));
        const chief = role && fplan.organisers.find((o) => o.key === role.organiserKey);
        if (chief) {
          await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
          await page.goto(`${URL}?code=${chief.accessCode}`, { waitUntil: 'networkidle0' });
          await sleep(1200);
          await clickButton(/^Ma page$/).catch(() => {});
          await sleep(800);
          await phone('132-perso-responsable');
          await clickButton(/^Vue Planning$/);
          await sleep(500);
          await clickButton(/^Événement$/).catch(() => {});
          await sleep(400);
          await phone('133-perso-responsable-planning');
        }
        await page.setViewport({ width: 1600, height: 1000 });
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server?.kill();
  }

  console.log(problems.length ? problems.join('\n') : 'console propre');
  console.log(`captures dans ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
