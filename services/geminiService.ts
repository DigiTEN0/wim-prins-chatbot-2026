
import { GoogleGenAI } from "@google/genai";
import { Message, UserData, Source } from "../types";
import { STOCK } from "../constants";

export async function laadVoorraad(): Promise<void> {
  const proxies = [
    "https://api.allorigins.win/raw?url=",
    "https://corsproxy.io/?",
    "https://api.codetabs.com/v1/proxy?quest="
  ];
  
  const targetUrl = "https://wimprins.nl/vehicles.json?task=inventory&rid=10&world=all&page=1&limit=999";

  for (const proxy of proxies) {
    try {
      const response = await fetch(proxy + encodeURIComponent(targetUrl));
      if (!response.ok) continue;
      
      const data = await response.json();
      const inventory = data.inventory || (data.contents ? JSON.parse(data.contents).inventory : null);
      
      if (!inventory || !Array.isArray(inventory)) continue;

      const parser = new DOMParser();
      const gevonden = inventory
        .map((html: string) => {
          const doc = parser.parseFromString(html, "text/html");
          const a = doc.querySelector("a");
          const href = a?.getAttribute("href") || "";
          if (!href || href.length < 5) return null;

          const specs: Record<string, string> = {};
          doc.querySelectorAll('dt').forEach(dt => {
            const dd = dt.nextElementSibling;
            if (dd) specs[dt.textContent?.trim() || ''] = dd.textContent?.trim() || '';
          });

          const prijsMatch = (doc.body.textContent || "").match(/€\s*[\d\.,]+/);
          
          // Robuuste image extractie
          const img = doc.querySelector("img");
          let imageUrl = img?.getAttribute('data-src') || img?.getAttribute('src') || "";
          if (imageUrl && !imageUrl.startsWith('http')) {
            imageUrl = "https://wimprins.nl" + (imageUrl.startsWith('/') ? '' : '/') + imageUrl;
          }

          return {
            id: href.split("-").pop() || Math.random().toString(),
            brand: (doc.querySelector("h2, h3")?.textContent || "").split(" ")[0],
            model: (doc.querySelector("h2, h3")?.textContent || "").split(" ").slice(1).join(" "),
            year: parseInt(specs['Bouwjaar'] || "0"),
            price: prijsMatch ? prijsMatch[0].replace(/\s/g, "") : "Op aanvraag",
            mileage: specs['KM-stand'] || "",
            power: specs['Vermogen'] || "", 
            displacement: specs['Cilinderinhoud'] || "",
            cylinders: specs['Aantal cilinders'] || "",
            fuel: specs['Brandstof'] || "", 
            color: specs['Kleur'] || "",
            url: "https://wimprins.nl" + href,
            imageUrl: imageUrl,
            description: doc.body.textContent?.trim().slice(0, 200) || ""
          };
        })
        .filter(Boolean);

      if (gevonden.length > 0) {
        STOCK.length = 0;
        STOCK.push(...gevonden);
        console.log("Showroom gesynchroniseerd: " + STOCK.length + " auto's.");
        return; 
      }
    } catch (e) {
      console.warn("Proxy switch...");
    }
  }
}

export async function getChatResponse(
  userMessage: string, 
  history: Message[], 
  userData?: UserData
): Promise<{ text: string, sources?: Source[] }> {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

    // Enkel de eerste 100 auto's om token limits te sparen, maar genoeg voor context
    const voorraadContext = STOCK.slice(0, 100).map(a =>
      `${a.brand} ${a.model} (${a.year}) - ${a.price} [ID:${a.id}]`
    ).join("\n");

    // CRUCIAAL: Gemini MOET beginnen met een 'user' bericht.
    // We filteren het initiële bot-welkomstbericht (id '1') eruit.
    const validHistory = history
      .filter(m => m.id !== '1') 
      .map(m => ({
        role: m.role === 'user' ? 'user' : 'model' as any,
        parts: [{ text: m.text }]
      }));

    const systemInstruction = `Je bent de Senior Verkoopadviseur bij Wim Prins in Nunspeet. 
    Klantnaam: ${userData?.name || 'Gast'}.
    
    STIJLGIDS:
    - Praat met passie en autoriteit over exclusieve auto's.
    - Wees beknopt. Geen onnodige beleefdheidsvormen.
    - Gebruik ALLEEN de voorraadlijst hieronder.
    - Bij een specifiek advies, eindig ALTIJD met [CAR_IDS: id1, id2].
    - Nodig de klant uit voor een espresso in onze showroom (Galvaniweg 1, Nunspeet).

    HUIDIGE VOORRAAD:
    ${voorraadContext}`;

    const result = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: [
        ...validHistory,
        { role: 'user', parts: [{ text: userMessage }] }
      ],
      config: { 
        systemInstruction,
        temperature: 0.15
      }
    });

    return { text: result.text || "Ik kan op dit moment geen specifiek advies geven over onze collectie." };
  } catch (err: any) {
    console.error("DETAILED_API_ERROR:", err);
    return { text: "Mijn excuses, er is een tijdelijke storing in de verbinding met onze showroom. U kunt ons bereiken op 0341-257014." };
  }
}
