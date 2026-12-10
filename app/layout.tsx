import './globals.css';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'CloudBill — AWS FinOps', description: 'Understand your AWS spending. Optimize every dollar.' };
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>;
}
