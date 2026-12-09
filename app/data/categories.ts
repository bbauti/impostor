// Kept apart from the word lists so pages that only show names stay light.
export interface WordCategory {
  id: string
  name: string
  description: string
  premium: boolean
}

export const categories: WordCategory[] = [
  {
    id: "animals",
    name: "Animales",
    description: "Criaturas de tierra, mar y cielo",
    premium: false,
  },
  {
    id: "body_parts",
    name: "Partes del cuerpo",
    description: "Elementos anatómicos del cuerpo humano",
    premium: false,
  },
  {
    id: "action_verbs",
    name: "Verbos de accion",
    description: "Palabras que expresan movimientos o actividades",
    premium: false,
  },
  {
    id: "clothings",
    name: "Vestimenta",
    description: "Prendas de ropa y accesorios",
    premium: false,
  },
  {
    id: "family_members",
    name: "Miembros de la familia",
    description: "Relaciones familiares y parentescos",
    premium: false,
  },
  {
    id: "foods",
    name: "Comida",
    description: "Alimentos y platos típicos",
    premium: false,
  },
  {
    id: "fruits",
    name: "Frutas",
    description: "Frutos comestibles de plantas",
    premium: false,
  },
  {
    id: "vegetables",
    name: "Verduras",
    description: "Plantas comestibles y hortalizas",
    premium: false,
  },
  {
    id: "bedroom",
    name: "Habitacion",
    description: "Elementos de un dormitorio",
    premium: false,
  },
  {
    id: "living_furniture",
    name: "Muebles de el living",
    description: "Mobiliario para la sala de estar",
    premium: false,
  },
  {
    id: "kitchen_furniture",
    name: "Muebles de la cocina",
    description: "Mobiliario y utensilios de cocina",
    premium: false,
  },
  {
    id: "jobs",
    name: "Trabajos",
    description: "Profesiones y ocupaciones laborales",
    premium: false,
  },
  {
    id: "rooms",
    name: "Habitaciones",
    description: "Espacios en una casa o edificio",
    premium: false,
  },
  {
    id: "school",
    name: "Escuela",
    description: "Elementos y actividades escolares",
    premium: false,
  },
  {
    id: "vehicles",
    name: "Vehiculos",
    description: "Medios de transporte terrestres, aéreos y marítimos",
    premium: false,
  },

  {
    id: "argentine",
    name: "Palabras Argentinas",
    description: "Términos y expresiones típicas de Argentina",
    premium: true,
  },
]
