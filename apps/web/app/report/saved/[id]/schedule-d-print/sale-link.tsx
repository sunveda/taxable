export function SaleLink({
  id,
  index,
  label,
  excluded = false,
}: {
  id: string;
  index: number;
  label: string;
  excluded?: boolean;
}) {
  return (
    <a
      className="schedule-sale"
      id={'schedule-sale-' + index}
      href={
        '/report/saved/' +
        id +
        '/figures?' +
        new URLSearchParams({
          path: '/disposals/' + index + '/gain',
          worksheet: excluded ? 'excluded' : 'schedule',
        })
      }
    >
      {label} #{index + 1}
    </a>
  );
}
