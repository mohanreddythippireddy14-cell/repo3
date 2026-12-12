// Every activity below is fictional demonstration data, not a venue or booking offer.
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

export const CATEGORIES = freeze(['art', 'food', 'nature', 'culture', 'active']);

export const SAMPLE_ACTIVITIES = freeze([
  {id:'paper-lantern-gallery', name:'Paper Lantern Gallery', category:'art', description:'A fictional light-filled gallery of prints and small installations.', durationMinutes:60, cost:180, opens:'10:00', closes:'18:00', stepFree:true, indoor:true, area:'Old Quarter', color:'#d98760'},
  {id:'block-print-studio', name:'Block Print Studio', category:'art', description:'A fictional guided introduction to printing a small keepsake.', durationMinutes:75, cost:320, opens:'11:00', closes:'17:00', stepFree:true, indoor:true, area:'Market Lane', color:'#c97756'},
  {id:'riverside-garden', name:'Riverside Garden', category:'nature', description:'A fictional garden loop with level paths and quiet places to pause.', durationMinutes:60, cost:0, opens:'08:00', closes:'18:00', stepFree:true, indoor:false, area:'River Walk', color:'#688e70'},
  {id:'canopy-conservatory', name:'Canopy Conservatory', category:'nature', description:'A fictional indoor collection of leafy plants under a glass roof.', durationMinutes:45, cost:60, opens:'09:00', closes:'17:00', stepFree:true, indoor:true, area:'Garden District', color:'#6b967c'},
  {id:'spice-courtyard', name:'Spice Courtyard', category:'food', description:'A fictional covered tasting counter with a fixed sample menu.', durationMinutes:60, cost:220, opens:'11:00', closes:'20:00', stepFree:true, indoor:true, area:'Market Lane', color:'#bc8b36'},
  {id:'orchard-cafe', name:'Orchard Café', category:'food', description:'A fictional neighbourhood café with a simple shared-table meal.', durationMinutes:45, cost:160, opens:'09:00', closes:'18:00', stepFree:true, indoor:true, area:'Garden District', color:'#c89b4f'},
  {id:'story-house', name:'The Story House', category:'culture', description:'A fictional small museum of local objects and oral histories.', durationMinutes:60, cost:120, opens:'10:00', closes:'18:00', stepFree:true, indoor:true, area:'Old Quarter', color:'#8e79a1'},
  {id:'clocktower-view', name:'Clocktower View', category:'culture', description:'A fictional open-air lookout reached by stairs.', durationMinutes:45, cost:80, opens:'09:00', closes:'17:00', stepFree:false, indoor:false, area:'Old Quarter', color:'#977b93'},
  {id:'movement-loft', name:'Movement Loft', category:'active', description:'A fictional beginner-friendly movement session in an accessible studio.', durationMinutes:60, cost:240, opens:'09:00', closes:'19:00', stepFree:true, indoor:true, area:'West Arcade', color:'#5b879b'},
  {id:'lakeside-trail', name:'Lakeside Trail', category:'active', description:'A fictional level outdoor route for a gentle group walk.', durationMinutes:60, cost:0, opens:'07:00', closes:'18:00', stepFree:true, indoor:false, area:'Lake Quarter', color:'#668e9e'},
  {id:'rooftop-sculpture', name:'Rooftop Sculpture Yard', category:'art', description:'A fictional outdoor sculpture terrace accessed by a staircase.', durationMinutes:45, cost:150, opens:'10:00', closes:'18:00', stepFree:false, indoor:false, area:'West Arcade', color:'#b77f61'},
  {id:'heritage-arcade', name:'Heritage Arcade', category:'culture', description:'A fictional covered arcade with illustrated history panels.', durationMinutes:45, cost:0, opens:'10:00', closes:'19:00', stepFree:true, indoor:true, area:'Old Quarter', color:'#8c7c9e'}
]);

export const DEFAULT_INPUT = freeze({
  version:1,
  date:'2026-12-13',
  people:[
    {id:'mira', name:'Mira', budget:650, availableFrom:'10:00', availableUntil:'17:00', interests:['art','food'], stepFree:false},
    {id:'dev', name:'Dev', budget:500, availableFrom:'10:30', availableUntil:'16:30', interests:['nature','culture'], stepFree:true},
    {id:'asha', name:'Asha', budget:550, availableFrom:'10:00', availableUntil:'16:00', interests:['food','culture'], stepFree:false}
  ],
  settings:{weather:'clear', maxStops:3, transferMinutes:15}
});
