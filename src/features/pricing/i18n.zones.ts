import { addTranslations } from "@/i18n";

addTranslations("fr", "translation", {
  zones: {
    title: "Zones de livraison", map: "Carte des zones de livraison", list: "Zones", empty: "Aucune zone. Ajoutez-en une, puis dessinez-la sur la carte.",
    add: "Ajouter une zone", newName: "Nouvelle zone {{n}}", toDraw: "À dessiner", active: "Active", inactive: "Inactive",
    name: "Nom", color: "Couleur", fee: "Frais ($)", billed: "Facturé au client : {{price}}", priority: "Priorité", priorityHint: "La priorité la plus élevée l'emporte en cas de chevauchement.",
    notes: "Notes", activeSwitch: "Zone active", brush: "Dessiner (pinceau)", points: "Dessiner (points)", remove: "Supprimer la zone",
    confirmRemove: "Supprimer la zone « {{name}} »?", brushToolbar: "Pinceau", brushHint: "Maintenez et glissez sur la carte pour peindre la zone. Relâchez pour fermer le contour. Échap pour annuler.",
    depot: "Dépôt", simulator: "Point simulé", radius: "Rayon de service : {{km}} km", select: "Sélectionner la zone {{name}}", editing: "Modifier la zone", readOnly: "Lecture seule.",
    tooltip: "{{name}} : {{fee}} $", selected: "Zone sélectionnée",
  },
});

addTranslations("en", "translation", {
  zones: {
    title: "Delivery zones", map: "Delivery zones map", list: "Zones", empty: "No zones yet. Add one, then draw it on the map.",
    add: "Add a zone", newName: "New zone {{n}}", toDraw: "To draw", active: "Active", inactive: "Inactive",
    name: "Name", color: "Colour", fee: "Fee ($)", billed: "Billed to the customer: {{price}}", priority: "Priority", priorityHint: "The highest priority wins where zones overlap.",
    notes: "Notes", activeSwitch: "Active zone", brush: "Draw (brush)", points: "Draw (points)", remove: "Delete zone",
    confirmRemove: "Delete the zone \"{{name}}\"?", brushToolbar: "Brush", brushHint: "Press and drag on the map to paint the zone. Release to close the outline. Esc to cancel.",
    depot: "Depot", simulator: "Simulated point", radius: "Service radius: {{km}} km", select: "Select zone {{name}}", editing: "Edit zone", readOnly: "Read only.",
    tooltip: "{{name}}: ${{fee}}", selected: "Selected zone",
  },
});
