export default function manifest() {
  return {
    name: "Reading Tutor",
    short_name: "Tutor",
    start_url: "/",
    display: "standalone",
    background_color: "#f7f5ef",
    theme_color: "#1f4d46",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
