// ================= Fachbegriff- & Abkürzungs-Lexikon (offline) =================
// Elektronik, Hardware, Logistik & Vertrag. Kürzel: [Langform, deutsche Erklärung].
// Kurze Großbuchstaben-Kürzel werden nur bei exakter Schreibweise erkannt (IC ≠ „ic“),
// Wörter wie „Skonto“ auch in anderer Groß-/Kleinschreibung.

const L = {
  // ----- Elektronik & Hardware -----
  PMIC: ['Power Management IC', 'Spannungsversorgungs-Chip: erzeugt und steuert mehrere Spannungen für Prozessor, Display, Akku und Ladevorgang. Fällt er aus, startet das Gerät oft gar nicht oder zieht zu viel Strom.'],
  LDO: ['Low-Dropout Regulator', 'Linearer Spannungsregler, der eine Spannung mit sehr kleinem Spannungsabfall stabil herunterregelt. Liefert saubere, rauscharme Spannung – wird dabei aber warm.'],
  DCDC: ['DC/DC-Wandler', 'Schaltregler, der eine Gleichspannung effizient in eine andere umwandelt (hoch oder runter). Weniger Wärme als ein LDO.'],
  MOSFET: ['Metal-Oxide-Semiconductor Field-Effect Transistor', 'Elektronischer Schalter bzw. Verstärker, der mit Spannung am Gate gesteuert wird. Häufig in Netzteilen, Ladeschaltungen und Motortreibern.'],
  IC: ['Integrated Circuit', 'Integrierter Schaltkreis („Chip“): viele Bauteile in einem Gehäuse.'],
  SMD: ['Surface-Mounted Device', 'Oberflächenmontiertes Bauteil: wird direkt auf die Leiterplatte gelötet, ohne Löcher durchzustecken.'],
  THT: ['Through-Hole Technology', 'Durchsteckmontage: Bauteilbeine werden durch Bohrungen der Platine gesteckt und verlötet.'],
  BGA: ['Ball Grid Array', 'Chip-Gehäuse mit Lötkugeln an der Unterseite. Zum Austauschen braucht man Heißluft/Reballing-Equipment.'],
  PCB: ['Printed Circuit Board', 'Leiterplatte (Platine), auf der die Bauteile sitzen und verbunden sind.'],
  ESD: ['Electrostatic Discharge', 'Elektrostatische Entladung. Kann Chips unbemerkt zerstören – deshalb ESD-Armband, ESD-Matte und ESD-Verpackung.'],
  EMV: ['Elektromagnetische Verträglichkeit', 'Geräte dürfen andere nicht stören und sollen selbst gegen Störungen robust sein.'],
  LCD: ['Liquid Crystal Display', 'Flüssigkristall-Anzeige; braucht eine Hintergrundbeleuchtung.'],
  OLED: ['Organic Light-Emitting Diode', 'Display, bei dem jeder Pixel selbst leuchtet. Tiefes Schwarz, dünn – aber empfindlicher gegen Einbrennen.'],
  LED: ['Light-Emitting Diode', 'Leuchtdiode.'],
  FPC: ['Flexible Printed Circuit', 'Flexibles Flachbandkabel bzw. flexible Leiterplatte, z. B. zwischen Display und Hauptplatine.'],
  NTC: ['Negative Temperature Coefficient', 'Temperaturfühler-Widerstand: sinkt der Widerstand bei Wärme. Wird z. B. im Akku zur Überwachung genutzt.'],
  ADC: ['Analog-Digital-Converter', 'Wandelt eine analoge Spannung in einen digitalen Zahlenwert.'],
  GPIO: ['General Purpose Input/Output', 'Frei programmierbarer Pin eines Chips als Ein- oder Ausgang.'],
  I2C: ['Inter-Integrated Circuit', 'Zweidrahtiger Datenbus (SDA/SCL), über den Chips Daten austauschen.'],
  SPI: ['Serial Peripheral Interface', 'Schneller serieller Datenbus mit separaten Leitungen für Takt, Senden und Empfangen.'],
  UART: ['Universal Asynchronous Receiver/Transmitter', 'Einfache serielle Schnittstelle (TX/RX), oft zum Debuggen.'],
  USB: ['Universal Serial Bus', 'Standard-Schnittstelle für Daten und Strom.'],
  PD: ['Power Delivery', 'USB-Ladestandard, der Spannung und Strom aushandelt (bis 240 W).'],
  SoC: ['System on a Chip', 'Ein Chip mit Prozessor, Grafik, Speicher-Controller und mehr.'],
  CPU: ['Central Processing Unit', 'Hauptprozessor.'],
  GPU: ['Graphics Processing Unit', 'Grafikprozessor.'],
  RAM: ['Random Access Memory', 'Flüchtiger Arbeitsspeicher; Inhalt geht beim Ausschalten verloren.'],
  ROM: ['Read-Only Memory', 'Festspeicher, der nur gelesen wird.'],
  SSD: ['Solid State Drive', 'Speicherlaufwerk ohne bewegliche Teile (Flash).'],
  NAND: ['NAND-Flash', 'Nichtflüchtiger Flash-Speicher in SSDs, Handys und USB-Sticks.'],
  EMMC: ['Embedded MultiMediaCard', 'Fest aufgelöteter Flash-Speicher in einem Gehäuse mit Controller.'],
  BMS: ['Battery Management System', 'Schutz- und Überwachungselektronik für Akkus (Überladung, Tiefentladung, Temperatur).'],
  SMPS: ['Switched-Mode Power Supply', 'Schaltnetzteil.'],
  RF: ['Radio Frequency', 'Hochfrequenz, z. B. Funk, WLAN, Bluetooth, Mobilfunk.'],
  NFC: ['Near Field Communication', 'Funk auf wenige Zentimeter, z. B. fürs kontaktlose Bezahlen.'],
  FPGA: ['Field-Programmable Gate Array', 'Chip, dessen Logik nachträglich frei programmiert werden kann.'],
  MCU: ['Microcontroller Unit', 'Kleiner Computer-Chip mit Prozessor, Speicher und Anschlüssen.'],
  RoHS: ['Restriction of Hazardous Substances', 'EU-Richtlinie, die bestimmte Schadstoffe (Blei, Cadmium …) in Elektrogeräten verbietet.'],
  CE: ['Conformité Européenne', 'Kennzeichen: Produkt erfüllt die EU-Anforderungen und darf im EWR verkauft werden.'],
  REACH: ['EU-Chemikalienverordnung', 'Registrierung, Bewertung und Beschränkung chemischer Stoffe in der EU.'],
  WEEE: ['Waste Electrical and Electronic Equipment', 'EU-Richtlinie zur Entsorgung von Elektro-Altgeräten (durchgestrichene Mülltonne).'],
  // ----- Logistik & Handel -----
  MOQ: ['Minimum Order Quantity', 'Mindestbestellmenge: weniger verkauft der Lieferant nicht.'],
  EXW: ['Ex Works (Incoterm)', 'Ab Werk: Käufer holt die Ware beim Verkäufer ab und trägt ab dort alle Kosten und Risiken.'],
  FCA: ['Free Carrier (Incoterm)', 'Frei Frachtführer: Verkäufer übergibt die Ware am benannten Ort dem Spediteur des Käufers.'],
  FOB: ['Free on Board (Incoterm)', 'Frei an Bord: Verkäufer trägt Kosten und Risiko bis die Ware im Seehafen auf dem Schiff ist.'],
  CIF: ['Cost, Insurance and Freight (Incoterm)', 'Kosten, Versicherung und Fracht bis zum Bestimmungshafen sind im Preis; das Risiko geht schon bei Verladung an den Käufer.'],
  DAP: ['Delivered at Place (Incoterm)', 'Geliefert benannter Ort: Verkäufer liefert bis zum Ziel; Einfuhrzoll und -steuern zahlt der Käufer.'],
  DDP: ['Delivered Duty Paid (Incoterm)', 'Geliefert verzollt: Verkäufer trägt alle Kosten und Risiken bis zum Ziel, inklusive Zoll und Einfuhrumsatzsteuer.'],
  RMA: ['Return Merchandise Authorization', 'Rücksendenummer: Ohne diese Freigabe nimmt der Händler Reklamationen oder Retouren nicht an.'],
  EOL: ['End of Life', 'Produkt wird nicht mehr hergestellt oder unterstützt – Restbestände und Ersatzteile werden knapp.'],
  NRND: ['Not Recommended for New Designs', 'Bauteil läuft aus; nicht mehr in neue Entwicklungen einplanen.'],
  BOM: ['Bill of Materials', 'Stückliste: alle Bauteile und Mengen eines Produkts.'],
  SKU: ['Stock Keeping Unit', 'Interne Artikelnummer eines Händlers zur Lagerverwaltung.'],
  EAN: ['European Article Number', 'Strichcode-Nummer (13-stellig) zur Produktidentifikation.'],
  GTIN: ['Global Trade Item Number', 'Weltweite Artikelnummer (z. B. EAN/UPC).'],
  MPN: ['Manufacturer Part Number', 'Teilenummer des Herstellers.'],
  PO: ['Purchase Order', 'Bestellung beim Lieferanten.'],
  RFQ: ['Request for Quotation', 'Preisanfrage an Lieferanten.'],
  ETA: ['Estimated Time of Arrival', 'Voraussichtliche Ankunft bzw. Lieferzeit.'],
  ETD: ['Estimated Time of Departure', 'Voraussichtliche Abfahrt bzw. Versandzeit.'],
  AWB: ['Air Waybill', 'Luftfrachtbrief: Beleg für den Transport per Flugzeug.'],
  CMR: ['Convention relative au contrat de transport international de marchandises par route', 'Internationaler Frachtbrief für Straßentransport.'],
  HS: ['Harmonized System', 'Internationaler Zolltarif-Code für Waren (HS-Code).'],
  EORI: ['Economic Operators Registration and Identification', 'EU-Nummer für Unternehmen, die Waren ein- oder ausführen.'],
  LTL: ['Less than Truckload', 'Teilladung: Transport von Waren, die keinen ganzen LKW füllen.'],
  FTL: ['Full Truckload', 'Komplette LKW-Ladung.'],
  Incoterms: ['International Commercial Terms', 'Weltweit einheitliche Handelsklauseln: wer Transport, Zoll, Risiko und Kosten trägt.'],
  Konnossement: ['Bill of Lading', 'Seefrachtbrief: Quittung, Transportvertrag und Warenwert-Papier der Reederei.'],
  // ----- Vertrag & Finanzen -----
  AGB: ['Allgemeine Geschäftsbedingungen', 'Vorformulierte Vertragsbedingungen, die ein Unternehmen allen Kunden stellt.'],
  'USt-IdNr.': ['Umsatzsteuer-Identifikationsnummer', 'Steuernummer fürs EU-Ausland, z. B. DE123456789. Wichtig für steuerfreie innergemeinschaftliche Lieferungen.'],
  USt: ['Umsatzsteuer', 'Deutsche Bezeichnung der Mehrwertsteuer (19 % bzw. 7 %).'],
  MwSt: ['Mehrwertsteuer', 'Umsatzsteuer, die im Preis steckt (19 % bzw. 7 %).'],
  Skonto: ['Zahlungsnachlass', 'Preisabzug bei schneller Zahlung, z. B. „2 % Skonto bei Zahlung innerhalb 8 Tagen“.'],
  Netto: ['Preis ohne Steuer', 'Betrag ohne Umsatzsteuer.'],
  Brutto: ['Preis mit Steuer', 'Betrag inklusive Umsatzsteuer.'],
  IBAN: ['International Bank Account Number', 'Internationale Kontonummer, in Deutschland 22 Zeichen (DE…).'],
  BIC: ['Bank Identifier Code', 'Internationale Bankleitzahl (SWIFT-Code).'],
  SEPA: ['Single Euro Payments Area', 'Einheitlicher Euro-Zahlungsraum für Überweisungen und Lastschriften.'],
  AG: ['Aktiengesellschaft', 'Kapitalgesellschaft, deren Anteile als Aktien gehandelt werden können.'],
  GmbH: ['Gesellschaft mit beschränkter Haftung', 'Firmenform, bei der die Gesellschafter nur mit dem Stammkapital haften.'],
  UG: ['Unternehmergesellschaft (haftungsbeschränkt)', 'Mini-GmbH: Gründung ab 1 € Stammkapital.'],
  eK: ['eingetragener Kaufmann', 'Einzelunternehmer, der im Handelsregister steht.'],
  HRB: ['Handelsregister Abteilung B', 'Registernummer von Kapitalgesellschaften (GmbH, AG).'],
  Gewährleistung: ['gesetzliche Mängelhaftung', 'Der Verkäufer haftet für Mängel, die schon beim Kauf vorlagen – in der Regel 2 Jahre.'],
  Garantie: ['freiwillige Herstellerzusage', 'Zusätzliche Leistung des Herstellers oder Händlers – unabhängig von der gesetzlichen Gewährleistung.'],
  Kulanz: ['Entgegenkommen', 'Freiwillige Lösung ohne rechtliche Pflicht.'],
  Mahnung: ['Zahlungserinnerung mit Frist', 'Aufforderung zu zahlen; löst Verzug aus und kann Mahngebühren und Zinsen zur Folge haben.'],
  Fälligkeit: ['Zahlungstermin', 'Datum, bis zu dem der Betrag beim Empfänger sein muss.'],
  'z. Hd.': ['zu Händen', 'Zur Aufmerksamkeit einer bestimmten Person im Unternehmen.'],
  'ggf.': ['gegebenenfalls', 'Falls nötig oder zutreffend.'],
  'inkl.': ['inklusive', 'Eingeschlossen.'],
  'zzgl.': ['zuzüglich', 'Zusätzlich dazu (z. B. „zzgl. MwSt.“ = Steuer kommt noch dazu).'],
  'p. a.': ['per annum', 'Pro Jahr.'],
  NDA: ['Non-Disclosure Agreement', 'Geheimhaltungsvereinbarung.'],
  SLA: ['Service Level Agreement', 'Vereinbarung über Leistungsqualität, z. B. Reaktions- und Reparaturzeiten.'],
  DSGVO: ['Datenschutz-Grundverordnung', 'EU-Gesetz zum Schutz personenbezogener Daten.'],
  AVV: ['Auftragsverarbeitungsvertrag', 'Vertrag nach DSGVO, wenn ein Dienstleister personenbezogene Daten für dich verarbeitet.'],
};
// Kurz-Schreibweisen
const ALIAS = { 'ust-idnr': 'USt-IdNr.', 'ust-id': 'USt-IdNr.', 'ustid': 'USt-IdNr.', 'ust.-idnr': 'USt-IdNr.', 'ust-idnr.': 'USt-IdNr.', 'mwst.': 'MwSt', 'ust.': 'USt', 'ggf': 'ggf.', 'inkl': 'inkl.', 'zzgl': 'zzgl.', 'dc/dc': 'DCDC', 'dc-dc': 'DCDC', 'e.k.': 'eK', 'bol': 'Konnossement' };

const exact = new Map(Object.keys(L).map(k => [k, k]));
const loose = new Map(Object.keys(L).map(k => [k.toLowerCase(), k]));
const isAcro = k => k.length <= 6 && k === k.toUpperCase() || /^(eK|SoC|RoHS|GmbH|MwSt|USt|UG)$/.test(k);

/** Text (Wort/Kürzel) → { term, long, text } oder null */
export function lookup(raw) {
  let s = String(raw || '').replace(/ /g, ' ').trim().replace(/^[("„“'‚]+|[)"“”'’,;:!?]+$/g, '');
  if (!s || s.length > 40) return null;
  const tries = [s, s.replace(/[.]+$/, ''), s.replace(/\.$/, '') + '.'];
  for (const t of tries) {
    let key = exact.get(t);
    if (!key) { const lk = loose.get(t.toLowerCase()); if (lk && !isAcro(lk)) key = lk; }
    if (!key && ALIAS[t.toLowerCase()]) key = ALIAS[t.toLowerCase()];
    if (!key && /s$/.test(t) && exact.get(t.slice(0, -1)) && isAcro(t.slice(0, -1))) key = t.slice(0, -1);       // ICs, MOSFETs
    if (key && L[key]) return { term: key, long: L[key][0], text: L[key][1] };
  }
  return null;
}
