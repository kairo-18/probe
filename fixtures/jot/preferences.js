for (const name of ['sort', 'size'])
  document.getElementById(name).onchange = (event) => jot.set({ [name]: name === 'size' ? Number(event.target.value) : event.target.value });
document.querySelector('button').onclick = () => jot.closePreferences();
jot.read().then(({ sort, size }) => { document.getElementById('sort').value = sort; document.getElementById('size').value = size; });
