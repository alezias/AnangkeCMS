// Prints each process of the container with its users and abilities.
import fs from 'node:fs';
for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const of = (name) => new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1];
    const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').slice(0, 110);
    console.log(`pid=${pid} ppid=${of('PPid')} uid=${of('Uid')} Eff=${of('CapEff')} Prm=${of('CapPrm')} Amb=${of('CapAmb')} Bnd=${of('CapBnd')} NNP=${of('NoNewPrivs')} ${command}`);
  } catch {}
}
