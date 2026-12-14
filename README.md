# Raines Family Holiday Cards

A web portfolio for viewing the Raines family holiday cards through the years.

## Adding New Holiday Cards Each Year

No code changes are needed to add a new year's card—the site automatically detects the most recent year on load and showcases it first.

1. Export the front and back of the new card as PNG files named:
   - `cards/{year}-front.png`
   - `cards/{year}-back.png`

   For example, for 2027:
   ```text
   cards/2027-front.png
   cards/2027-back.png
   ```

2. Add both files to the `cards/` directory.
3. Commit and push your changes.

The next time the page loads, it automatically discovers the new year, showcases it first, and adds it to the left end of the timeline and the **All years** archive. If a card ever only has a front image, the flip button is automatically disabled for that year.

## Viewing Locally

Serve the repository root with any static file server, for example:

```sh
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000) in your browser.
