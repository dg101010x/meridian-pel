# Data expansion: how more data can improve the estimates

Public summary. Research notes only; nothing here is wired into the app.

## The starting point

Most Meridian shops have under eight weeks of sales and only a few price changes. With so little data, a shop's
own numbers can't pin down price sensitivity on their own. So the result leans on a sensible starting point,
then moves away from it as the shop's own evidence builds up. Two things follow from that. First, the most
useful extra data is data that makes the shop's own measurement less biased. Second, the next most useful is
data that makes the starting point narrower without making it overconfident.

A second point is that the large public retail datasets (supermarket scanner panels such as Dominick's,
dunnhumby, M5 and Favorita) cover grocery. Most Square sellers are cafes, restaurants, salons and boutiques.
External panels can help with packaged-goods categories. For food service and services, the main source of
better starting points will be the pilot itself.

## Ideas, ranked

| # | Idea | Why it helps | Effort |
|---|---|---|---|
| 1 | Use more of the Square data: posted prices, discounts, categories, stock-outs, item cost | Separates regular prices from discounts, which otherwise blur the measured effect. It also treats sold-out days as limited stock rather than low demand, groups similar items, and makes use of cost changes | Small-medium |
| 2 | A known-truth test bench | Every other idea has to show a gain on simulated and real data, with honest intervals, before it ships | Medium |
| 3 | Category starting points learned from public research panels | Narrower starting ranges for grocery-like items, used only as a starting point and never redistributed | Medium |
| 4 | Pooling within a shop | Items with no price changes borrow from similar items in the same shop that do have changes | Small-medium |
| 5 | Privacy-safe pooling across pilot shops | Only summary numbers are shared, never sales rows. A shop's own data is never used in its own starting point, and small groups are never shown | Medium |
| 6 | Calendar, holiday and weather controls | Cut the noise in daily sales and stop holiday-timed price changes from being misread | Small (calendar) to medium (weather) |
| 7 | Related items and menu-wide repricing | When a whole menu goes up at once, the measured response is the menu-level one. Label it as such | Medium |
| 8 | Borrowing weekly and seasonal sales patterns from larger datasets | Less noise for very short histories, without borrowing anyone's price response | Medium |
| 9 | Machine-learning methods for differences between shops | Useful later, with long histories. On thin data they can absorb the price signal or invent effects | Large |
| 10 | Inflation adjustment, competitor prices, local demographics as direct controls | Little value at eight weeks, rarely available, or better used only to set the starting point | — |

## How we would prove a gain

1. **Simulation study.** The study is planned before any results come in. We simulate shops with a known true
   price sensitivity, varying history length, number of price changes, noise, discounting, and how different
   supermarket shoppers are from small-shop shoppers. Each method is scored on error, interval coverage, interval
   width and the quality of the resulting pricing decisions.
2. **Thin-slice tests on real panels.** We cut short windows out of long store histories and check whether the
   estimate from the short window lands where the full history says it should. Stores and categories used for
   scoring are never used for fitting.
3. **Held-out shops in the pilot.** Starting points are checked on shops they were not built from. A new data
   source is kept only if it measurably improves predictions on held-out data. Field results are tracked as
   monitors, because the pilot is too small to rank close alternatives.

## Risks we design around

- **Leakage.** No shop, store or time period is used both to build a method and to score it.
- **Domain shift.** Supermarket shoppers aren't corner-shop or cafe customers. External starting points carry
  extra uncertainty, and they lose weight automatically when they don't match what we see.
- **Licences.** Research-only datasets are used only to inform starting points. They are never redistributed,
  and they are switched off if the terms don't allow the use.
- **Overconfidence.** A narrower range is accepted only when held-out checks show the intervals are still
  honest. Results that rest mostly on a starting point are labelled that way, with low confidence.

## Roadmap

1. Bring in the richer Square fields and calendar controls, and build the test bench.
2. Add category starting points from public research panels, and keep them only if they pass the held-out checks.
3. Turn on privacy-safe pooling across shops, and use local context to adjust starting points, once enough
   pilot shops have data.
