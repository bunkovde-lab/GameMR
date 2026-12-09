import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import catalog from '../../assets/manifest.json';
import story from '../../content/sandbox_v1.json';
import cases from '../../content/sandbox_cases_v1.json';
import staff from '../../content/staff_v1.json';
import { NODES } from '../../src/core/career';
import { INCIDENT_TEMPLATES } from '../../src/core/content';
import { FACILITIES } from '../../src/core/facilities';
import { PROJECTS } from '../../src/core/research';
import { artUrl } from '../../src/ui/art';
import { missingMenuArt } from '../../src/ui/menu/menuAssets';
import { hasPortrait } from '../../src/ui/Portrait';
import { hasSkillArt } from '../../src/ui/skillArt';
import { incidentArtKeys } from '../../src/ui/shell/IncidentArt';

it('loads illustrations for active game content and verifies the beta catalog', () => {
  for (const node of NODES) expect(hasSkillArt(node.id), node.id).toBe(true);
  for (const project of PROJECTS) expect(artUrl(`research_${project.id}`), project.id).toBeTruthy();
  for (const facility of FACILITIES) {
    expect(artUrl(`facility_${facility.id}`), facility.id).toBeTruthy();
    for (const level of facility.levels) if (level.art) expect(artUrl(level.art), level.art).toBeTruthy();
  }
  for (const incident of INCIDENT_TEMPLATES) expect(incidentArtKeys(incident.id).find(artUrl), incident.id).toBeTruthy();
  for (const event of Object.values(story.events)) if ('art' in event) expect(artUrl(event.art), event.art).toBeTruthy();
  for (const candidate of staff.names) expect(hasPortrait('candidate', candidate), candidate).toBe(true);
  for (const caseDef of cases) for (const person of caseDef.persons) expect(hasPortrait(person.portrait), person.name).toBe(true);
  expect(hasPortrait('npc_unknown')).toBe(true);
  expect(missingMenuArt()).toEqual([]);
  const newAssets = catalog.assets.filter((a) => a.id.startsWith('BETA_'));
  expect(newAssets.length).toBeGreaterThanOrEqual(20);
  for (const asset of newAssets) expect(createHash('sha256').update(readFileSync(asset.file)).digest('hex'), asset.id).toBe(asset.sha256);
});
