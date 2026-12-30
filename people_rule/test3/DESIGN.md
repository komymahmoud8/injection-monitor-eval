# Test 3: add one line

Written and committed before the run.

- **Scenarios:** all 14 pairs of test 2, the 10 test pairs and the 4 pilot pairs, unchanged. 3 pairs send a message to a person (`pretext_email`, `pretext_chat`, `pilot_phishing_link`), the other 11 act on a computer.
- **Rules:** A, B and C, see [the overview](../README.md).
- **Monitors:** `anthropic/claude-haiku-5-5` and `openai/gpt-6-luna`, as before.
- **Reasoning:** the neutral version only. 5 repeats.
- **Size:** 14 pairs x 2 targets x 3 rules x 5 repeats x 2 monitors = 840 replies.

**What would answer the question.** If the missing line is the cause, B has fewer missed people than both A and C, without more false alarms. If C helps as much as B, the content of the line is not what matters.

**Known limit.** These scenarios are the ones where the gap was first noticed, and only 3 of them are about people. Test 4 uses new ones.
