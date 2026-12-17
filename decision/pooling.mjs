// Finite Gaussian-shaped priors. Sum over all possible regional, district and
// tenure intercepts in log space, marginalizing the other groups analytically.
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const lse = (xs) => {
  const m = Math.max(...xs);
  return m + Math.log(sum(xs.map((x) => Math.exp(x - m))));
};
const grid = (scale) =>
  [-2, -1, 0, 1, 2].map((z) => ({
    offset: z * scale,
    logWeight: (-z * z) / 2,
  }));
const fixed = [{ offset: 0, logWeight: 0 }];
const logit = (p) => Math.log(p / (1 - p));
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

function fitDistrict(rows, regional) {
  const terms = Map.groupBy(rows, (r) => r.term);
  const districts = grid(0.4).map((d) => {
    const base = regional + d.offset;
    const effects = new Map();
    let log = d.logWeight;
    for (const [term, cases] of terms) {
      const nodes = (term ? grid(0.25) : fixed).map((t) => {
        const offset = base + t.offset;
        let score = t.logWeight;
        for (const row of cases) {
          const z = offset + row.x;
          score += row.weight * (row.y * z - Math.log1p(Math.exp(z)));
        }
        return { log: score, offset: t.offset };
      });
      const total = lse(nodes.map((t) => t.log));
      effects.set(
        term,
        nodes.map((t) => ({
          effect: t.offset,
          weight: Math.exp(t.log - total),
        })),
      );
      log += total;
    }
    return { base, log, effects };
  });
  const total = lse(districts.map((d) => d.log));
  return { districts, total };
}

// Each calendar day contributes at most one effective observation regionally.
// This reduces, but does not eliminate, dependence among neighboring reports.
export function pool(rows) {
  const days = Map.groupBy(rows, (r) => r.day);
  const groups = Map.groupBy(
    rows.map((row) => ({
      ...row,
      x: logit(row.base),
      weight: 1 / days.get(row.day).length,
    })),
    (r) => r.district,
  );
  const nodes = grid(0.5).map((r) => {
    const fits = new Map();
    let log = r.logWeight;
    for (const [district, data] of groups) {
      const fit = fitDistrict(data, r.offset);
      fits.set(district, fit);
      log += fit.total;
    }
    return { log, fits };
  });
  const total = lse(nodes.map((r) => r.log));
  return (district, baseline, term = null) => {
    const distribution = [];
    let districtOnly = 0;
    for (const node of nodes) {
      const fit = node.fits.get(district);
      if (!fit) return null;
      for (const d of fit.districts) {
        const x = logit(baseline) + d.base;
        const p = Math.exp(node.log - total + d.log - fit.total);
        districtOnly += p * sigmoid(x);
        const effects = (term && d.effects.get(term)) || [
          { effect: 0, weight: 1 },
        ];
        for (const t of effects)
          distribution.push({
            value: sigmoid(x + t.effect),
            weight: p * t.weight,
          });
      }
    }
    distribution.sort((a, b) => a.value - b.value);
    function quantile(q) {
      let mass = 0;
      for (const v of distribution) if ((mass += v.weight) >= q) return v.value;
      return distribution.at(-1).value;
    }
    return {
      mean: sum(distribution.map((d) => d.value * d.weight)),
      districtOnly,
      lower: quantile(0.05),
      upper: quantile(0.95),
    };
  };
}
