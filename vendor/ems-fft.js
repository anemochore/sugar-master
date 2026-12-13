// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.

// Extracted from EMS ba30cf0473f052f8cea33f5de74409193879534f index.html.



class SuiteTemFft {
  constructor(n) {
    if ((n & (n - 1)) !== 0)
      throw new Error("FFT size must be a power of two.");
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let x = i,
        r = 0;
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r;
    }
  }
  transform(re, im, inverse = false) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const angle = ((inverse ? 2 : -2) * Math.PI) / len,
        wr0 = Math.cos(angle),
        wi0 = Math.sin(angle);
      for (let i = 0; i < n; i += len) {
        let wr = 1,
          wi = 0,
          half = len >> 1;
        for (let j = 0; j < half; j++) {
          const u = i + j,
            v = u + half,
            tr = wr * re[v] - wi * im[v],
            ti = wr * im[v] + wi * re[v];
          re[v] = re[u] - tr;
          im[v] = im[u] - ti;
          re[u] += tr;
          im[u] += ti;
          const nextWr = wr * wr0 - wi * wi0;
          wi = wr * wi0 + wi * wr0;
          wr = nextWr;
        }
      }
    }
    if (inverse)
      for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] /= n;
      }
  }
}

export { SuiteTemFft };
