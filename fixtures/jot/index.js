const $ = (selector) => document.querySelector(selector);
const say = (text) => ($('[role=status]').textContent = text);
function draw({ notes, sort, size }) {
  document.body.style.fontSize = size + 'px';
  const shown = [...notes].sort((a, b) => (sort === 'newest' ? b.id - a.id : a.id - b.id));
  $('ul').replaceChildren(...shown.map((note) => {
    const item = document.createElement('li');
    const label = document.createElement('label');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: note.done });
    box.onchange = async () => draw(await jot.toggle(note.id));
    label.append(box, ' ' + note.text);
    label.className = note.done ? 'done' : '';
    item.append(label);
    return item;
  }));
  // J1: counts every note, also those that are done.
  $('#count').textContent = `${notes.length} still to do`;
}
$('form').onsubmit = async (event) => {
  event.preventDefault();
  const field = $('input[type=text]');
  const text = field.value.trim();
  // J3: the empty note is refused, the long one is not.
  if (!text) return say('Write something first.');
  field.value = '';
  say('');
  draw(await jot.add(text));
};
$('#preferences').onclick = () => jot.preferences();
$('#export').onclick = async () => say(await jot.export());
$('#help').onclick = () => jot.help();
jot.onState(draw);
jot.read().then(draw);
