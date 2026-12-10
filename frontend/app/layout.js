import "./globals.css";

export const metadata = {
  title: "Reading Tutor",
  description: "Reads and explains your textbooks",
  appleWebApp: { capable: true, title: "Reading Tutor" },
  icons: { icon: "/icon-192.png", apple: "/icon-192.png" },
};

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#1f4d46" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
