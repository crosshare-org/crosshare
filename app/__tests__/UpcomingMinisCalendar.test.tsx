import { jest } from '@jest/globals';
import { fireEvent, render, screen } from '../lib/testingUtils.js';

jest.unstable_mockModule('../lib/dailyMinis.js', () => ({
  getMiniIdForDate: () => Promise.resolve(null),
}));

const { UpcomingMinisCalendar } =
  await import('../components/UpcomingMinisCalendar.js');

test.each([
  ['2026-01-31', '>'],
  ['2026-03-31', '<'],
])('from %s the %s button shows February', async (date, button) => {
  render(
    <UpcomingMinisCalendar
      value={new Date(`${date}T12:00:00Z`)}
      disableExisting={true}
      onChange={() => undefined}
    />,
    {}
  );

  fireEvent.click(screen.getByText(button));

  expect(await screen.findByText('February')).toBeInTheDocument();
});
