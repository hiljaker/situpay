import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';

export default function ContractorLayout({ children }: { children: ReactNode }) {
  return <AppShell variant="contractor">{children}</AppShell>;
}
