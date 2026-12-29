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

In a second trial, 200 jobs were asked of a catalog with 112 tools. With the names and descriptions alone, the right tool was among the three for 195 jobs (98%) with the classifier and for 159 (80%) by words. Aliases written by hand gave 194 (97%) and 168 (84%). So with a classifier, a new catalog can start from what programs say about themselves. Without one, aliases help.
