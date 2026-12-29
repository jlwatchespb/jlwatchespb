import type { ReactNode } from 'react';

export function Records({ label, columns, children }: { label: string; columns: string[]; children: ReactNode }) {
  return (
    <div className="records" data-list tabIndex={-1}>
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th scope="col" key={col} data-column={col}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function RecordLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="record-link font-semibold text-white" href={href}>
      {children}
    </a>
  );
}

export function Cell({ label, children }: { label: string; children: ReactNode }) {
  return <td data-column={label}>{children}</td>;
}
