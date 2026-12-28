// Legt goedgekeurde voorstellen vast in Apple Herinneringen en Agenda.
import * as Calendar from 'expo-calendar/legacy';
import { proposalDate, type Proposal } from './pure';

export async function saveTask(p: Proposal, source: string) {
  const { granted } = await Calendar.requestRemindersPermissionsAsync();
  if (!granted) throw new Error('Geef OpnameMaatje toegang tot Herinneringen via Instellingen > Privacy en beveiliging > Herinneringen.');
  const due = proposalDate(p);
  await Calendar.createReminderAsync(null, {
    title: p.title, notes: `Uit opname: ${source}`,
    ...(due && { dueDate: due, alarms: [{ absoluteDate: due.toISOString() }] }),
  });
}

/** Opent Apple's eigen agendascherm, zodat je alles nog kunt aanpassen. Geeft false terug bij annuleren. */
export async function saveEvent(p: Proposal, source: string): Promise<boolean> {
  const start = proposalDate(p) ?? new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000);
  const result = await Calendar.createEventInCalendarAsync({
    title: p.title, notes: `Uit opname: ${source}`, startDate: start,
    endDate: new Date(start.getTime() + 3_600_000), allDay: !!p.date && !p.time,
  });
  return result.action === 'saved';
}
