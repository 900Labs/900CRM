const dealCount = 501;
const rows = ['title,value,currency,stage'];

for (let index = 0; index < dealCount; index += 1) {
  const number = String(index).padStart(4, '0');
  const longTitle = index > 0 && index % 11 === 0
    ? ' with a deliberately long title to exercise variable-height cards and scrolling'
    : '';
  rows.push(`Pipeline QA ${number}${longTitle},${index + 1},USD,Lead`);
}

process.stdout.write(`${rows.join('\n')}\n`);
