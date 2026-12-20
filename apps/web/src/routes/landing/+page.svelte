<script lang="ts">
  import LandingPage from '$lib/landing/LandingPage.svelte';

  const title = 'Phonia with AI — audio labeling and review';
  const description =
    "Phonia records, annotates, and measures speech, in the browser or as a desktop app. Pitch, formant, intensity, and harmonicity analysis are checked against Praat under matched settings. Free and open source.";
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />

  <meta property="og:type" content="website" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />

  <meta name="theme-color" content="#0c1211" />

  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      "name": "Phonia with AI — audio labeling and review",
      "description": "Phonia records, annotates, and measures speech, in the browser or as a desktop app. Pitch, formant, intensity, and harmonicity analysis are checked against Praat under matched settings. Free and open source.",
      "mainEntity": {
        "@type": "SoftwareApplication",
        "name": "Phonia with AI",
        "applicationCategory": "MultimediaApplication",
        "operatingSystem": "Web, Windows, macOS, Linux",
        "offers": {
          "@type": "Offer",
          "price": "0",
          "priceCurrency": "USD"
        }
      }
    }
  </script>
</svelte:head>

<LandingPage />
