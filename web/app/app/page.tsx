import { redirect } from 'next/navigation';
import Workspace from '@/components/Workspace';
import { getMe } from '@/lib/server';

export default async function AppPage() {
  const me = await getMe();
  if (!me) redirect('/login');
  return <Workspace email={me.email} />;
}
