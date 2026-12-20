import type {TableConfig} from './app/vision/table';

/**
 * MASSE DEINES TISCHES – alle Angaben in Zentimetern (Dezimalpunkt, z. B. 3.52).
 *
 * Nach dem Speichern lädt die App im Entwicklungsmodus (pnpm start) automatisch neu.
 * Ausgangswerte: Leonhart Pro Tournament (Händlerangaben, Rest geschätzt).
 *
 * So wird gemessen:
 * - "Heim" ist die Seite mit den Griffen der Heim-Mannschaft (grün im Simulator), das Heim-Tor ist
 *   das Tor, vor dem der Heim-Torwart steht.
 * - Längen entlang des Tisches (x) misst du von der Heim-Torwand (Innenseite, Spielfeldkante).
 * - Positionen quer zum Tisch (Figuren) misst du von der Innenseite der Bande auf der Griffseite
 *   der jeweiligen Stange.
 */
export const TABLE_CONFIG: TableConfig = {
  name: 'Mein Tisch',

  // Spielfeld innen: Torwand bis Torwand und Bande bis Bande.
  field: {length: 111.3, width: 68},

  // Torbreite innen (Pfosten bis Pfosten) und Höhe der Toröffnung.
  goal: {width: 20.5, height: 10},

  ball: {diameter: 3.52},

  // Der Simulator nutzt alle Maße. Die Bandenhöhe bestimmt auch die sichtbare Spielfläche.
  cabinet: {
    wallThickness: 3.15, // Banden-/Wandstärke
    goalBoxDepth: 15.85, // Torkasten hinter der Torlinie
    wallHeight: 13, // Bandenhöhe über dem Spielfeld
    frontDepth: 20, // sichtbare Front unter dem Spielfeld
  },

  rodShape: {
    diameter: 1.6,
    height: 8.4, // Stangenmitte über dem Spielfeld
    handleLength: 11, // Griff
    // Wie weit die Stange auf der Seite ohne Griff aus der Bande ragt, wenn sie ganz zum Griff
    // gezogen ist (von der Außenseite der Bande).
    farEndOverhang: 2,
  },

  // Figur, gemessen von der Stangenmitte (Drehpunkt).
  figure: {
    headAbovePivot: 4.2, // Stangenmitte bis Kopf oben
    pivotToFoot: 7.2, // Stangenmitte bis Fußspitze
    chestWidth: 3.4, // Breite des Oberkörpers quer zum Tisch
    footWidth: 2.2, // Fußbreite quer zum Tisch (blockt den Ball)
    footDepth: 2.6, // Fußtiefe entlang des Tisches
  },

  // Alle 8 Stangen vom Heim-Tor zum Gast-Tor. Reihenfolge, Team und Rolle nicht ändern.
  // x:       Abstand Stangenmitte von der Heim-Torwand
  // length:  Gesamtlänge vom Stangenende bis zum Griffende
  // figures: Mitte jeder Figur, Stange ganz zum eigenen Griff gezogen (Anschlag),
  //          gemessen von der Bande auf der Griffseite
  // stroke:  Weg der Figuren von Anschlag zu Anschlag
  rods: [
    {team: 'home', role: 'goalie', x: 3.2, length: 109, figures: [25.65], stroke: 16.7},
    {team: 'home', role: 'defense', x: 18.19, length: 129.5, figures: [3.5, 26.7], stroke: 37.8},
    {
      team: 'away',
      role: 'attack',
      x: 33.17,
      length: 117,
      figures: [3.5, 21.8, 40.1],
      stroke: 24.4,
    },
    {
      team: 'home',
      role: 'midfield',
      x: 48.16,
      length: 104.5,
      figures: [3.5, 15.6, 27.7, 39.8, 51.9],
      stroke: 12.6,
    },
    {
      team: 'away',
      role: 'midfield',
      x: 63.14,
      length: 104.5,
      figures: [3.5, 15.6, 27.7, 39.8, 51.9],
      stroke: 12.6,
    },
    {
      team: 'home',
      role: 'attack',
      x: 78.13,
      length: 117,
      figures: [3.5, 21.8, 40.1],
      stroke: 24.4,
    },
    {team: 'away', role: 'defense', x: 93.11, length: 129.5, figures: [3.5, 26.7], stroke: 37.8},
    {team: 'away', role: 'goalie', x: 108.1, length: 109, figures: [25.65], stroke: 16.7},
  ],

  // Linien auf dem Spielfeld. Abstände von der Torlinie, Breiten quer zum Tisch.
  // Eine Größe von 0 blendet das Element aus.
  markings: {
    lineWidth: 0.6,
    centerCircleRadius: 9, // Mittelkreis
    kickOffSpotRadius: 1.2, // Anstoßpunkt
    penaltyArea: {depth: 26, width: 41.5}, // Strafraum
    goalArea: {depth: 13, width: 28}, // Torraum
    penaltyArc: {center: 18.5, radius: 13}, // Halbkreis vor dem Strafraum: Mittelpunkt, Radius
    spot: {distance: 33.5, radius: 0.6}, // Orientierungspunkt auf der Mittelachse
  },
};
