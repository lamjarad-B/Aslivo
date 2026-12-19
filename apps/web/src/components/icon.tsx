const paths = {
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  calendar:
    'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 17h2',
  people:
    'M14 21v-2a6 5 0 0 0-12 0v2M11.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 5a3 3 0 0 1 0 6M16.5 14Q22 14 22 19v2',
  search: 'M17.5 10.4a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 1 1 14.4 0M15.5 15.5 21 21',
  world:
    'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-5.8 4-5.8 16 0 20 5.8-4 5.8-16 0-20Z',
  right: 'M3 12h17M14 5l7 7-7 7',
  up: 'M5 19 19 5M6 5h13v13',
  down: 'm6 9 6 6 6-6',
  ticket: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4ZM15 5v2m0 4v2m0 4v2',
  verified: 'M12 2c3 2 6 3 9 3v6c0 5-4 9-9 11-5-2-9-6-9-11V5q4 0 9-3Zm-4 10 3 3 5-6',
  price: 'M3 3h10l9 9-10 10-9-9ZM10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  cancel: 'M3 10a9 9 0 1 1 1 7M3 4v6h6M12 7v5l4 2',
  watch: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  plus: 'M5 12h14M12 5v14',
  close: 'M5 5 19 19M19 5 5 19',
  bag: 'M4 8h16l1 13H3ZM8 10V6a4 4 0 1 1 8 0v4',
  menu: 'M3 7h18M3 16h18',
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
