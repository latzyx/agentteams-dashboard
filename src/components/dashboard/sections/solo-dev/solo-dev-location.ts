import { hashForSection, resolveHash } from '@/lib/nav-hash';
import { soloProjectNamePattern } from '@/lib/solo-dev-api';

export interface SoloDevLocation {
  project: string;
  ticket: string;
  presentation?: 'workspace'|'drawer';
}

const taskIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const section = 'solo-dev';

/** Only identifiers are retained in the URL. All task data is read from the Controller. */
export function readSoloDevLocation(raw?: string): SoloDevLocation | null {
  if (raw === undefined && typeof window === 'undefined') return null;
  const resolved = resolveHash((raw ?? window.location.hash).replace(/^#/, ''), id => id === section);
  if (resolved?.section !== section) return null;
  const project = resolved.params?.get('project') ?? '';
  const ticket = resolved.params?.get('ticket') ?? '';
  const presentation=resolved.params?.get('view');
  const validTicket=(!project||soloProjectNamePattern.test(project))&&taskIdPattern.test(ticket);
  return {
    project: soloProjectNamePattern.test(project) ? project : '',
    ticket: validTicket?ticket:'',
    ...(validTicket&&(presentation==='workspace'||presentation==='drawer')?{presentation}:{}),
  };
}

/** Preserve the current view across reload without persisting a second task state. */
export function writeSoloDevLocation(project: string, ticket: string,presentation?:'workspace'|'drawer') {
  if (typeof window === 'undefined') return;
  // Late mutations in an unmounted section must not replace some other page's route.
  if (window.location.hash && !readSoloDevLocation()) return;
  const params = new URLSearchParams();
  if (soloProjectNamePattern.test(project)) params.set('project', project);
  if (taskIdPattern.test(ticket)) {params.set('ticket', ticket);if(presentation)params.set('view',presentation);}
  const hash = '#' + hashForSection(section) + (params.size ? '?' + params : '');
  if (window.location.hash !== hash) window.history.replaceState(window.history.state, '', hash);
}
