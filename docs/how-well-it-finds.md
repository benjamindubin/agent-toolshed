# How well it finds

On December 28, 2026, the search was tried on 250 tools of five public MCP servers: GitHub, Playwright, Slack, and the MCP project's filesystem and Git servers. Their names and descriptions were used as they stand.

| Search                                          | The right tool among the three shown | The right tool first |
| ----------------------------------------------- | ------------------------------------ | -------------------- |
| Toolshed with a classifier and its own defaults | 117 (98%)                            | 109 (91%)            |
| Toolshed by words, without a classifier         | 106 (88%)                            | 83 (69%)             |
| Pi's own search by words                        | 98 (82%)                             | 74 (62%)             |

- **The tools.** The servers list 273. The classifier takes at most 254 tools in one question, so 23 that no job asks for were left out.
- **The jobs.** A model wrote 60 requests, each from the description of one tool. Two others then put each request into search words without seeing the tools. That makes 120 jobs.
- **What counts as right.** Only the tool that a request was written for, also when a second tool could do the job.
- **The classifier** was a small model on the same computer. It read the name of each tool and the first 80 characters of its description, as Toolshed does without aliases. Half of the answers took 2.4 seconds or less.
- **Pi's search** was called as a function and not in a session.

A request written from a description may use its words, which makes these jobs easier than real ones.

## When no tool does the job

This is where a search by words is weak, and where a classifier helps most.

**Made-up jobs.** On December 30, 2026, the same 250 tools were asked for 60 jobs that none of them does, such as "read my bank balance". A model wrote them, and they are short.

| Search                      | Jobs of 60 where no tool was shown |
| --------------------------- | ---------------------------------- |
| With a classifier           | 60                                 |
| By words                    | 53                                 |
| By words, up to version 1.1 | 14                                 |

By words, the right tool for the 120 jobs above stays among the three as often as before. A classifier errs too: in an earlier trial with 12 such jobs, it showed a message tool of Slack for "send a text message to my wife".

**Real requests are harder.** We also took 130 real requests from daily use, half of them nine words or longer, on our own catalog. For 38, the classifier said that no tool fits. By words alone, 37 of these 38 still led to a tool. Longer requests share more words with some description. So without a classifier, read a result as a suggestion, and check that it does the whole job. The answer says this too. To avoid most of it, [connect a classifier](settings.md#connect-a-classifier).

These 38 were judged by the classifier itself and not by a person, so the figure shows how often the two searches disagree.

## A second trial

In a second trial, 200 jobs were asked of a catalog with 112 tools. With the names and descriptions alone, the right tool was among the three for 195 jobs (98%) with the classifier and for 159 (80%) by words. Aliases written by hand gave 194 (97%) and 168 (84%). So with a classifier, a new catalog can start from what programs say about themselves. Without one, aliases help.
