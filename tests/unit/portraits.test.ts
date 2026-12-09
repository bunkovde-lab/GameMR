import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import start from '../../content/staff_start.json';
import manifest from '../../assets/manifest.json';

/** ART-005: каждому стартовому сотруднику — утверждённый портрет и его игровые копии; оригиналы не изменены. */
describe('ART-005 портреты', () => {
  const portraits = manifest.assets.filter((a) => a.id.startsWith('PORTRAIT_P'));

  it('12 портретов на 12 стартовых сотрудников, имена совпадают', () => {
    expect(portraits).toHaveLength(12);
    for (const s of start.staff) {
      const n = String(Number(s.id.slice(1))).padStart(2, '0');
      const a = portraits.find((x) => x.id === `PORTRAIT_P${n}`)!;
      expect(a.role).toContain(s.name);
      expect(a.status).toBe('integrated');
    }
  });

  it('оригиналы совпадают с хешем из реестра, игровые копии существуют', () => {
    for (const a of portraits) {
      const buf = readFileSync(a.file);
      expect(createHash('sha256').update(buf).digest('hex')).toBe(a.sha256);
      const n = a.id.slice(-2);
      expect(existsSync(`assets/characters/web/portrait_p${n}.webp`)).toBe(true);
      expect(existsSync(`assets/characters/web/face_p${n}.webp`)).toBe(true);
    }
  });
});

/** ART-008: в CSS подключены только одобренные файлы; неутверждённые (шапка, стяги, герб) не используются. */
describe('ART-008 UI-kit PNG', () => {
  const css = readFileSync('src/ui/kit-png.css', 'utf8');
  const kit = manifest.assets.filter((a) => a.file.includes('/kit_v2/'));
  it('каждый файл из CSS существует и одобрен', () => {
    const used = [...css.matchAll(/kit_v2\/([\w]+\.png)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThanOrEqual(8);
    for (const f of used) {
      const a = kit.find((x) => x.file.endsWith(f))!;
      expect(existsSync(a.file)).toBe(true);
      expect(a.status).toBe('integrated');
    }
  });
  it('файлы на приёмке в CSS не попали', () => {
    for (const a of kit.filter((x) => x.status === 'review')) expect(css).not.toContain(a.file.split('/').pop()!);
  });
});

/** ART-009: 12 кандидатов на найм — по одному на имя из пула; лицо сохраняется после найма (привязка по имени). */
describe('ART-009 портреты кандидатов', async () => {
  const rules = (await import('../../content/staff_v1.json')).default as { names: string[] };
  const cands = manifest.assets.filter((a) => a.id.startsWith('ART009_CANDIDATE_C'));

  it('12 файлов на 12 имён пула, утверждены, хеши совпадают, игровые копии есть', () => {
    expect(cands).toHaveLength(12);
    rules.names.slice(0, cands.length).forEach((name, i) => {
      const n = String(i + 1).padStart(2, '0');
      const a = cands.find((x) => x.id === `ART009_CANDIDATE_C${n}`)!;
      expect(a.role).toContain(name);
      expect(a.status).toBe('approved');
      expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
      expect(existsSync(`assets/characters/web/portrait_c${n}.webp`)).toBe(true);
      expect(existsSync(`assets/characters/web/face_c${n}.webp`)).toBe(true);
    });
  });
});

/** ART-011: фон допросной и 9 лиц фигурантов; ключи совпадают с content/cases_v1.json. */
describe('ART-011 допросная и фигуранты', async () => {
  const cases = (await import('../../content/cases_v1.json')).default as { cases: { persons: { portrait: string }[] }[] };
  const keys = cases.cases.flatMap((c) => c.persons.map((p) => p.portrait));
  it('у каждого фигуранта есть файл, хеш из реестра и игровые копии', () => {
    expect(keys).toHaveLength(9);
    for (const k of keys) {
      const a = manifest.assets.find((x) => x.file === `assets/characters/${k}.png`)!;
      expect(a, k).toBeTruthy();
      expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
      expect(existsSync(`assets/characters/web/portrait_${k}.webp`)).toBe(true);
      expect(existsSync(`assets/characters/web/face_${k}.webp`)).toBe(true);
    }
  });
  it('фон допросной в реестре и на месте', () => {
    const a = manifest.assets.find((x) => x.file === 'assets/backgrounds/interrogation_room_bg.png')!;
    expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
  });
});

/** ART-015: 12 сцен событий W10, утверждены Дмитрием 2026-11-09. Хеши совпадают, у каждой есть игровая webp-копия того же кадра. */
describe('ART-015 сцены W10', () => {
  const scenes = manifest.assets.filter((a) => a.id.startsWith('scene_'));
  it('12 сцен 1920×1080, утверждены, хеши совпадают, webp рядом', () => {
    expect(scenes).toHaveLength(12);
    for (const a of scenes) {
      expect(a.status).toBe('approved');
      expect([a.width, a.height]).toEqual([1920, 1080]);
      expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
      expect(existsSync(a.file.replace(/\.png$/, '.webp'))).toBe(true);
    }
  });
});

/** ART-003/004: 7 щитов карты (PNG 256×320 с альфой) и 7 значков SVG 24×24; у каждого типа вызова есть свой значок. */
describe('ART-003/004 значки карты', () => {
  const marks = manifest.assets.filter((a) => a.id.startsWith('ART003004_'));
  it('14 файлов, хеши совпадают, у PNG есть webp-копия, все типы вызовов покрыты', async () => {
    expect(marks).toHaveLength(14);
    for (const a of marks) {
      expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
      if (a.file.endsWith('.png')) {
        expect([a.width, a.height, a.alpha]).toEqual([256, 320, true]);
        expect((a as { webCopies?: string[] }).webCopies?.every((w) => existsSync(w))).toBe(true);
      }
    }
    const { INCIDENT_MARKER, SQUAD_MARKER, CLUSTER_MARKER } = await import('../../src/ui/map/entities');
    const { INCIDENT_TEMPLATES } = await import('../../src/core/content');
    for (const t of INCIDENT_TEMPLATES) expect(INCIDENT_MARKER[t.id], t.id).toBeTruthy();
    for (const k of [...Object.values(INCIDENT_MARKER), SQUAD_MARKER, CLUSTER_MARKER]) {
      expect(marks.some((a) => a.file === `assets/ui/markers/${k}.png`), k).toBe(true);
      expect(marks.some((a) => a.file === `assets/ui/markers/${k}.svg`), k).toBe(true);
    }
  });
});

/** ART-016: 8 помещений и 8 предметов исследований на все id из контента; хеши совпадают, есть webp-копии. */
describe('ART-016 Дирекция', () => {
  it('16 файлов на все помещения и проекты', async () => {
    const arts = manifest.assets.filter((a) => a.id.startsWith('ART016_'));
    expect(arts).toHaveLength(16);
    for (const a of arts) {
      expect(createHash('sha256').update(readFileSync(a.file)).digest('hex')).toBe(a.sha256);
      expect((a as { webCopies?: string[] }).webCopies?.every((w) => existsSync(w))).toBe(true);
    }
    const fac = JSON.parse(readFileSync('content/facilities_v1.json', 'utf8'));
    const res = JSON.parse(readFileSync('content/research_v1.json', 'utf8'));
    const facIds = (fac.facilities ?? fac).map((x: { id: string }) => x.id);
    const resIds = (res.projects ?? res.research ?? res).filter((x: { sandboxOnly?: boolean }) => !x.sandboxOnly).map((x: { id: string }) => x.id);
    for (const id of facIds) expect(existsSync(`assets/facilities/facility_${id}.png`), id).toBe(true);
    for (const id of resIds) expect(existsSync(`assets/research/research_${id}.png`), id).toBe(true);
  });
});
