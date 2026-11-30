Feature: Issue 571: the app signs with old ledger data when its node has a validated ledger that does not move
    # The app is on Xahau Testnet (the network of the e2e suite) through a test node (stale-node-proxy.js): a real node that can stop moving
    # its validated ledger while it still answers. Debug build only (the app is sent to the test node through
    # Metro's inspector).

    Background:
        Then the app connects to Xahau Testnet through the test node

    Scenario: The app uses the test node
        Then I unlock the app for issue 571 if it is locked
        Then I tap 'tab-Home'
        Given I should have 'home-tab-view'
        Then I note what the app knows about its node as 'healthy'
        Then I keep a picture named '1-home-healthy-node'

    Scenario: Healthy node: the user adds an asset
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
        Then I keep a picture named '1b-result-healthy-node'
        Then I tap 'close-button'

    Scenario: The node goes stale: it answers, its validated ledger does not move
        Then the test node goes 'stale'
        Then I wait 100 seconds
        Then I note what the app knows about its node as 'stale for 100 s'
        Then I keep a picture named '2-home-stale-node'

    Scenario: The user signs on the stale node: the transaction fails
        Then I tap 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq.EUR'
        Given I should have 'currency-settings-overlay'
        Given I should wait 10 sec to see 'line-remove-button'
        Then I tap 'line-remove-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I keep a picture named '3-review-on-stale-node'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 60 sec to see 'failed-result-view'
        Then I keep a picture named '4-result-on-stale-node'
        Then I note what the app knows about its node as 'after the first sign'
        Then I tap 'close-button'
        Then I wait 3 seconds
        Then I keep a picture named '4b-after-close'
        Then I close a system alert if one shows

    Scenario: The user tries again: the same transaction, the same failure
        Then I tap 'tab-Home'
        Then I tap 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq.EUR'
        Given I should have 'currency-settings-overlay'
        Given I should wait 10 sec to see 'line-remove-button'
        Then I tap 'line-remove-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should wait 60 sec to see 'failed-result-view'
        Then I keep a picture named '5-result-second-try'
        Then I note what the app knows about its node as 'after the second sign'
        Then I tap 'close-button'
        Then I wait 3 seconds
        Then I close a system alert if one shows

    Scenario: The node is healthy again: the same request works
        Then the test node goes 'live'
        Then I wait 12 seconds
        Then I tap 'tab-Home'
        Then I tap 'rhub8VRN55s94qWKDv6jmDy1pUykJzF3wq.EUR'
        Given I should have 'currency-settings-overlay'
        Given I should wait 10 sec to see 'line-remove-button'
        Then I tap 'line-remove-button'
        Given I should have 'review-transaction-modal'
        Then I scroll up 'review-content-container'
        Given I should see 'accept-button'
        Then I slide right 'accept-button'
        Then I type my passcode
        Given I should see 'submitting-view'
        Given I should wait 30 sec to see 'success-result-view'
        Then I keep a picture named '6-result-healthy-again'
        Then I tap 'close-button'
