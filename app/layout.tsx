import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Ledgerline | Paper trading desk",
  description: "An automated paper portfolio tracking sector momentum and performance against the S&P 500.",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><head><link rel="stylesheet" href="/desk.css" /></head><body>{children}</body></html>;
}
