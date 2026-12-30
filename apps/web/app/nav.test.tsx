import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Nav } from './nav';
import { usePathname } from 'next/navigation';

vi.mock('next/navigation', () => ({ usePathname: vi.fn() }));
vi.mock('next/link', () => ({
  default: ({
    prefetch,
    href,
    children,
    ...props
  }: React.ComponentProps<'a'> & { prefetch?: boolean | null }) => (
    <a href={href} data-fetch={prefetch === false ? 'manual' : 'default'} {...props}>
      {children}
    </a>
  ),
}));
it.each([
  '/report/saved/abc/schedule-d-print',
  '/report/saved',
  '/report/saved/abc/figures',
  '/report/saved/abc/ledger-print',
  '/report',
])('keeps navigation while avoiding speculative requests on %s', (path) => {
  vi.mocked(usePathname).mockReturnValue(path);
  const html = renderToStaticMarkup(
    <Nav
      items={[
        { href: '/fixes', label: 'Fix queue', count: 3 },
        { href: '/report', label: 'Report' },
      ]}
    />,
  );
  expect(html).toContain('href="/report"');
  expect(html).toContain('aria-current="page"');
  expect(html).toContain('href="/fixes"');
  expect(html).toContain('>3</span>');
  expect(
    html.match(path === '/report' ? /data-fetch="default"/g : /data-fetch="manual"/g),
  ).toHaveLength(2);
});
