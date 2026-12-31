// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import DataTable from './DataTable.svelte';
import KanbanBoard from './KanbanBoard.svelte';

describe('List identity', () => {
  it('moves table row elements with their records when refreshed rows reorder', async () => {
    const alpha = { id: 'a', name: 'Alpha' };
    const beta = { id: 'b', name: 'Beta' };
    const { rerender } = render(DataTable, {
      columns: [{ key: 'name', label: 'Name' }],
      rows: [alpha, beta],
    });
    const alphaRow = screen.getByRole('row', { name: 'Alpha' });
    const betaRow = screen.getByRole('row', { name: 'Beta' });

    await rerender({ rows: [{ ...beta, name: 'Updated Beta' }, { ...alpha }] });

    expect(screen.getByRole('row', { name: 'Updated Beta' })).toBe(betaRow);
    expect(screen.getByRole('row', { name: 'Alpha' })).toBe(alphaRow);
    expect(screen.getAllByRole('row').slice(1).map((row) => row.textContent?.trim())).toEqual([
      'Updated Beta', 'Alpha',
    ]);
  });

  it('opens a native table row once and leaves other controls alone', async () => {
    const fixture = { id: 'a', name: 'Fixture Alpha', details: 'Details' };
    const openRow = vi.fn();
    const options = createRawSnippet<[unknown]>(() => ({
      render: () => '<button type="button">Options</button>',
    }));
    const { container } = render(DataTable, {
      columns: [
        { key: 'options', label: 'Options', cell: options },
        { key: 'name', label: 'Name', openRow },
        { key: 'details', label: 'Details' },
      ],
      rows: [fixture],
    });
    container.tabIndex = -1;
    const row = screen.getByRole('row', { name: /Fixture Alpha/ });
    const nameCell = within(row).getByRole('cell', { name: 'Fixture Alpha' });
    const details = within(row).getByRole('cell', { name: 'Details' });
    expect(row.hasAttribute('tabindex')).toBe(false);

    await fireEvent.click(within(nameCell).getByRole('button', { name: 'Fixture Alpha' }));
    expect(openRow).toHaveBeenCalledExactlyOnceWith(fixture);
    openRow.mockClear();

    await fireEvent.click(within(row).getByRole('button', { name: 'Options' }));
    await fireEvent.click(details, { button: 1 });
    details.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await fireEvent.click(details);
    expect(openRow).not.toHaveBeenCalled();

    await fireEvent.click(details, { ctrlKey: true });
    expect(openRow).toHaveBeenCalledExactlyOnceWith(fixture);
  });

  it('keeps distinct cards through a reorder even with duplicate IDs and repeated entries', async () => {
    const alpha = { id: 'duplicate', name: 'Alpha' };
    const beta = { id: 'duplicate', name: 'Beta' };
    const repeated = { id: 'repeat', name: 'Repeated' };
    const column = { id: 'todo', label: 'To Do', items: [alpha, beta, repeated, repeated] };
    const card = createRawSnippet<[unknown]>((item) => ({
      render: () => `<span>${(item() as typeof alpha).name}</span>`,
    }));
    const { rerender } = render(KanbanBoard, { columns: [column], card });
    const alphaCard = screen.getByText('Alpha').closest('[role="listitem"]');
    const betaCard = screen.getByText('Beta').closest('[role="listitem"]');

    await rerender({ columns: [{ ...column, items: [repeated, beta, repeated, alpha] }] });

    const cards = screen.getAllByRole('listitem');
    expect(cards.map((element) => element.textContent?.trim())).toEqual([
      'Repeated', 'Beta', 'Repeated', 'Alpha',
    ]);
    expect(cards[1]).toBe(betaCard);
    expect(cards[3]).toBe(alphaCard);
  });
});
