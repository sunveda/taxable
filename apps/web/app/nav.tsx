'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function Nav({ items }: { items: { href: string; label: string; count?: number }[] }) {
  const path = usePathname();
  // Saved worksheet pagination can leave the document while WebKit is still
  // prefetching live report and fix routes. Load those views only on navigation.
  const prefetch = path === '/report/saved' || path.startsWith('/report/saved/') ? false : null;
  return (
    <nav className="nav" aria-label="Main">
      {items.map((i) => {
        const current = i.href === '/' ? path === '/' : path.startsWith(i.href);
        return (
          <Link
            key={i.href}
            prefetch={prefetch}
            href={i.href}
            aria-current={current ? 'page' : undefined}
          >
            {i.label}
            {i.count ? <span className="count">{i.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
