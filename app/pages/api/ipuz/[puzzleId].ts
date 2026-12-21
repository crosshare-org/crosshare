import { NextApiRequest, NextApiResponse } from 'next';
import { exportIpuz } from '../../../lib/converter.js';
import { ipuzContest } from '../../../lib/ipuz.js';
import { getPuzzle } from '../../../lib/serverOnly.js';

export default async function ipuz(req: NextApiRequest, res: NextApiResponse) {
  const { puzzleId } = req.query;
  if (Array.isArray(puzzleId) || !puzzleId) {
    res.status(404).json({ statusCode: 404, message: 'bad puzzle params' });
    return;
  }
  const puzzle = await getPuzzle(puzzleId);
  if (!puzzle) {
    res.status(404).json({ statusCode: 404, message: 'failed to get puzzle' });
    return;
  }
  if (puzzle.pk) {
    res
      .status(403)
      .json({ statusCode: 403, message: 'no .ipuz for pack puzzles' });
    return;
  }
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
  res.setHeader(
    'Content-Disposition',
    'inline; filename="' + puzzle.t.replace(/[^\w ]/g, '') + '.ipuz"'
  );
  res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
  // a meta's answers, once anyone may reveal them (as /api/reveal allows)
  const contest = puzzle.ct_ans?.length
    ? ipuzContest(
        puzzle.ct_ans,
        (puzzle.pvu ?? puzzle.p).toMillis() + (puzzle.ct_rv_dl ?? 0),
        Date.now()
      )
    : undefined;
  res.end(Buffer.from(exportIpuz(puzzle, contest)));
}
