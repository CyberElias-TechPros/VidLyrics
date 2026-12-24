import type { MessageKey } from './en';

/**
 * French catalogue for the converted surface. Typed as a total function over
 * `MessageKey` — a missing key is a compile error, and `i18n.test.ts` pins
 * key parity so locales can never drift apart silently.
 */
export const fr: Record<MessageKey, string> = {
  // ---- Écran de création ----
  'start.heading': 'Que souhaitez-vous créer ?',
  'start.sub': 'Choisissez un point de départ — vous pourrez tout modifier ensuite. Le minutage, l’aperçu et le rendu ont lieu sur cet appareil.',
  'start.starterCards': 'Points de départ',
  'start.otherWays': 'Autres façons de démarrer',
  'start.language': 'Langue',
  'start.continue': 'Reprendre un projet',
  'start.demo': 'Essayer une démo chanson',
  'start.openFile': 'Ouvrir un fichier projet',
  'start.card.music.title': 'Vidéo musicale',
  'start.card.music.description': 'Transformez une chanson et ses paroles en vidéo de paroles synchronisée.',
  'start.card.music.cta': 'Importer une chanson',
  'start.card.music.hint': 'p. ex. des paroles avec des repères [Verse] / [Chorus]',
  'start.card.script.title': 'Vidéo scénario',
  'start.card.script.description': 'Transformez un script en scènes minutées, avec narration facultative.',
  'start.card.script.cta': 'Coller un script',
  'start.card.script.hint': 'p. ex. « La porte grince. Personne n’est là. »',
  'start.card.storyboard.title': 'Storyboard',
  'start.card.storyboard.description': 'Construisez votre vidéo scène par scène, avec illustrations et mouvements.',
  'start.card.storyboard.cta': 'Commencer un storyboard',
  'start.card.storyboard.hint': 'p. ex. Scène 1 — panorama urbain au crépuscule',
  'start.card.code.title': 'Vidéo en code',
  'start.card.code.description': 'Créez des vidéos programmables à partir d’une spécification JSON ou d’un modèle.',
  'start.card.code.cta': 'Ouvrir un modèle',
  'start.card.code.hint': 'p. ex. {"scenes": [{"text": "Ma scène", "duration": 3}]}',

  // ---- Visite guidée ----
  'tour.aria': 'Visite guidée',
  'tour.step': 'Étape {n} sur {m}',
  'tour.skip': 'Passer la visite',
  'tour.finish': 'Terminer',
  'tour.next': 'Suivant',
  'tour.1.title': '1 · Ajoutez votre contenu',
  'tour.1.body': 'Commencez par le menu Ajouter : une chanson de cet appareil, un fichier de paroles ou une scène vierge. Tout reste sur cet appareil.',
  'tour.2.title': '2 · Écrivez ou collez des paroles',
  'tour.2.body': 'Collez un script ou des paroles dans le panneau Script et créez des scènes librement modifiables — rien n’est verrouillé.',
  'tour.3.title': '3 · Vérifiez le minutage',
  'tour.3.body': 'Ouvrez l’étape Timing pour vérifier le minutage des mots. Le compteur de confiance signale ce qui reste à contrôler.',
  'tour.4.title': '4 · Exportez',
  'tour.4.body': 'Rendez un MP4, téléchargez des sous-titres ou enregistrez une sauvegarde portable avec médias depuis l’étape Export.',

  // ---- Assistant de réaccordage ----
  'rematch.aria': 'Réaccorder les repères',
  'rematch.title': 'Piste remplacée',
  'rematch.body': 'Vos repères suivent encore l’ancienne piste. Réaccordez-les à la nouvelle piste, retranscrivez-la, ou gardez tout tel quel — toute opération peut être annulée.',
  'rematch.redistribute': 'Redistribuer les repères',
  'rematch.transcribe': 'Retranscrire la nouvelle piste',
  'rematch.keep': 'Garder le minutage actuel',

  // ---- Changement de langue ----
  'lang.switched': 'Langue de l’interface : {name}'
};
