import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ReceiptLens — AI Expense & Settlement Agent',
  description:
    'Turn messy receipts, PDFs, and pasted emails into verified expense reports with minimal-transaction settlements.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
