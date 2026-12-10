import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Virallens - Chat with your documents',
  description: 'Upload your own PDFs and ask questions, with a citation on every answer.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
