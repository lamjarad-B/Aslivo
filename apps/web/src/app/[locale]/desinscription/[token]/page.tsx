import { OptOut } from './opt-out';
export const metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};
export default async function Unsubscribe({
  params,
}: {
  params: Promise<{ token: string; locale: string }>;
}) {
  const { token } = await params;
  return (
    <main className="container">
      <h1>Messages avant votre arrivée</h1>
      <OptOut token={token} />
    </main>
  );
}
