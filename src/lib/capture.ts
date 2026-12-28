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

/** Zet het direct in de standaardagenda van de iPhone en geeft de naam van die agenda terug, of null bij annuleren. */
export async function saveEvent(p: Proposal, source: string): Promise<string | null> {
  const start = proposalDate(p);
  const notes = `Uit opname: ${source}`;
  if (!start) {
    // Zonder datum kiest de gebruiker die zelf in Apple's eigen agendascherm.
    const hour = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000);
    const result = await Calendar.createEventInCalendarAsync({ title: p.title, notes, startDate: hour, endDate: new Date(hour.getTime() + 3_600_000) });
    return result.action === 'saved' ? 'je agenda' : null;
  }
  const { granted } = await Calendar.requestCalendarPermissionsAsync();
  if (!granted) throw new Error('Geef OpnameMaatje volledige toegang tot je agenda via Instellingen > Privacy en beveiliging > Agenda.');
  const calendar = await Calendar.getDefaultCalendarAsync();
  const allDay = !p.time;
  if (allDay) start.setHours(0, 0, 0, 0);
  const id = await Calendar.createEventAsync(calendar.id, {
    title: p.title, notes, startDate: start, allDay,
    endDate: allDay ? start : new Date(start.getTime() + 3_600_000),
  });
  // Lees terug, zodat 'vastgelegd' ook echt betekent dat het erin staat.
  if (!(await Calendar.getEventAsync(id))) throw new Error('De afspraak is niet in je agenda aangekomen.');
  return calendar.title;
}
