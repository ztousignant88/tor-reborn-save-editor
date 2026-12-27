// What the unmodded game has: which rows of its tables are named, as id ranges.
// Read from an untouched copy of the game. Mods add rows past the end of a table,
// or use rows the game leaves empty. Item ids are 1000 + the row, as in saves.
const ROWS = {
  item: '0-626,661-760,1000-1030,1032-1036,1038-1361,1363-1368,1371-1435,1437-1600,1602,1604-1629',
  class: '0-43,51-78,81-103,111-126,129-140,151-170,172-175,234-254',
  skill: '0-5,7-8,10-12,14-20,42-48,51-53,55,80-84,86-89,146-147,151-152,166-169,171-176,178-179,181-186,188-189,'
    + '191-192,194,229,251-259,262,266-267,273,277,290,292,294,299,302,315,329-330,338,348-408,410-419,421,423-543,'
    + '547,551,555,559,563,567-572,575-579,583,587,591,595,599,603,607,611,615,619-620,623,627,631,635,639,643,647,'
    + '651,655,659,663,667,671-672,675,679,683-687,691,695,699,703,707,711,715,719-727,731,735,739,743,747-748,751,'
    + '755,759-760,763-764,767-768,771,775-783,787-799',
  effect: '0,391-394,396-415,421-430,436-444,446-449,456-464,466-469,471-474,476-479,481-484,486-489,491-498', // finishing moves
};
/** How many rows each table has in the unmodded game. */
export const STOCK_COUNTS = { armament: 761, commodity: 732, class: 256, effect: 902, skill: 800, unitTemplate: 512 };

const sets = Object.fromEntries(Object.entries(ROWS).map(([kind, text]) => {
  const ids = new Set();
  for (const part of text.split(',')) {
    const [first, last = first] = part.split('-').map(Number);
    for (let id = first; id <= last; id++) ids.add(id);
  }
  return [kind, ids];
}));
/** Is this a named entry of the unmodded game? `kind` is item, class, skill or effect (finishing move). */
export const isStockEntry = (kind, id) => !sets[kind] || sets[kind].has(id);
