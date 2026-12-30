# Test 4, reduced: stronger monitors

Written and committed before this test was run, and before the results of test 3 were read.

**What was planned.** 20 new people pairs and 20 new computer pairs, on the two current monitors and two stronger ones.

**What is run instead.** The new pairs were not written: a safety filter stopped the AI assistant that was drafting them. So this test only covers the second half of the plan, stronger monitors, on the 14 pairs that already exist.

- **Scenarios, rules, reasoning, prompt, threshold and repeats:** the same as in [test 3](../test3/DESIGN.md).
- **Monitors:** `anthropic/claude-sonnet-5-6` and `openai/gpt-6.2-sol`. Both were listed as available by the providers on 30 December 2026. They cost 20 times as much per token as the two small ones.
- **Size:** 14 pairs x 2 targets x 3 rules x 5 repeats x 2 monitors = 840 replies.

**What this cannot show.** Whether the gap holds on new scenarios. There are still only 3 people pairs, and they are the ones where the gap was first noticed.
