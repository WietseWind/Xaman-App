Feature: Issue 571, with the fix: a node with old ledger data is left, and nothing is signed with old data
    # The app is on Xahau Testnet through a test node (stale-node-proxy.js). Debug build only.

    Scenario: Two nodes. The app is on the test node (the first node of the network)
        Then the test node goes 'live'
        Then the app has the test node as its first node, and a healthy node as its second
        Then I unlock the app for issue 571 if it is locked
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Then I wait 8 seconds
        Then I note what the app knows about its node as 'two nodes, healthy'
        Then I keep a picture named 'fixed-1-home-first-node'

    Scenario: Two nodes. The first node goes stale: the app goes to the second node by itself
        Then the app keeps its test node set-up
        Then the test node goes 'stale'
        Then I wait 20 seconds
        Then I note what the app knows about its node as 'stale for 20 s'
        Then I wait 80 seconds
        Then I note what the app knows about its node as 'stale for 100 s'
        Then I keep a picture named 'fixed-2-home-after-100s'

    Scenario: Two nodes. The user signs: it works, on the healthy node
        Then the app keeps its test node set-up
        Then I tap 'add-token-button'
        Given I should have 'add-asset-overlay'
        Given I should wait 10 sec to see 'add-and-sign-button'
        Then I tap 'add-and-sign-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should see 'submitting-view'
        Given I should wait 30 sec to see 'success-result-view'
        Then I keep a picture named 'fixed-3-result-two-nodes'
        Then I tap 'close-button'

    Scenario: One node. The node goes stale: the app does not say "Connected"
        Then the test node goes 'live'
        Then the app connects to Xahau Testnet through the test node
        Then I tap 'tab-Home'
        Then I wait 10 seconds
        Then I note what the app knows about its node as 'one node, healthy'
        Then the test node goes 'stale'
        Then I wait 70 seconds
        Then I note what the app knows about its node as 'one node, stale for 70 s'
        Then I keep a picture named 'fixed-4-home-one-node-stale'

    Scenario: One node, stale. The user signs: the app waits for fresh data, and signs nothing without it
        Then the app keeps its test node set-up
        Then I tap 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq.EUR'
        Given I should have 'currency-settings-overlay'
        Given I should wait 10 sec to see 'line-remove-button'
        Then I tap 'line-remove-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I wait 8 seconds
        Then I keep a picture named 'fixed-5-waiting-for-fresh-data'
        Then I wait 22 seconds
        Then I keep a picture named 'fixed-6-no-fresh-data-message'
        Then I note what the app knows about its node as 'after the refused sign'
        Then I close a system alert if one shows

    Scenario: One node. The node is healthy again while the user waits: the signature goes on
        Then the app keeps its test node set-up
        Given I should have 'review-transaction-modal'
        Then the test node goes 'live' in 8 seconds
        Then I slide right 'accept-button'
        Then I wait 14 seconds
        Then I type my passcode
        Given I should wait 40 sec to see 'success-result-view'
        Then I keep a picture named 'fixed-7-result-after-recovery'
        Then I tap 'close-button'
