import type { ReactNode } from 'react';

export default function KeySystemPublicLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <>
      <script
        data-cfasync="false"
        src="//dcbbwymp1bhlf.cloudfront.net/?wbbcd=1742103"
        async
      />
      {children}
    </>
  );
}
