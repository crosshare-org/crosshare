import { render, screen } from '@testing-library/react';
import { ColumnSpec, Table } from '../components/Table.js';

interface Row {
  clue: string;
}

class ResizeObserverMock implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}

  disconnect = () => undefined;
  unobserve = () => undefined;
  observe = (target: Element) => {
    this.callback(
      [
        {
          target,
          contentRect: {
            width: 1000,
            height: 400,
          },
          borderBoxSize: [{ inlineSize: 1000, blockSize: 400 }],
        } as ResizeObserverEntry,
      ],
      this
    );
  };
}

window.ResizeObserver = ResizeObserverMock;

test('marks truncated cell content and preserves its full text in a tooltip', () => {
  const clue =
    'One of my favorite Super Bowl ones ever was a 2000 one for e-Trade that had two humans and a monkey';
  const columns: ColumnSpec<Row>[] = [
    { key: 'clue', header: 'Clue', sortable: false, truncate: true },
  ];

  render(
    <Table columns={columns} data={[{ clue }]} onSort={() => undefined} />
  );

  const clueCell = screen.getByTitle(clue);
  expect(clueCell).toHaveClass('truncate');
  expect(clueCell).toHaveTextContent(clue);
});
