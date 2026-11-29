'use client';

import { useEffect, useRef } from 'react';

/** Use the rendered response so saving a report never triggers a second calculation. */
export function DownloadReport({
  json,
  filename,
  label,
}: {
  json: string;
  filename: string;
  label: string;
}) {
  const file = useRef<{ json: string; url: string } | null>(null);
  useEffect(() => {
    return () => {
      if (file.current) URL.revokeObjectURL(file.current.url);
      file.current = null;
    };
  }, []);
  function download() {
    const link = document.createElement('a');
    if (file.current?.json !== json) {
      if (file.current) URL.revokeObjectURL(file.current.url);
      file.current = {
        json,
        url: URL.createObjectURL(new Blob([json], { type: 'application/json' })),
      };
    }
    link.href = file.current.url;
    link.download = filename;
    link.click();
  }
  return (
    <button type="button" className="secondary" onClick={download}>
      {label}
    </button>
  );
}
