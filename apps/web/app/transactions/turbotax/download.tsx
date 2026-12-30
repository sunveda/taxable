'use client';
import { downloadFile } from '../../../lib/download-json';

export function Download({ csv, demo, label }: { csv: string; demo: boolean; label: string }) {
  return (
    <button
      type="button"
      className="button"
      onClick={() =>
        downloadFile(
          demo ? 'svdt-demo-turbotax-activity.csv' : 'svdt-turbotax-activity.csv',
          new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        )
      }
    >
      {label}
    </button>
  );
}
