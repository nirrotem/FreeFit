import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Timer;
import Toybox.WatchUi;

//! The connection to FreeFit on the phone, through the Garmin Connect app. On opening, the watch
//! says hello and the phone answers with the timer that is running, or that none is; after that
//! every timer started or stopped on the phone arrives by itself.
class PhoneLink {
    private const RETRY_MS = 5000;
    private const MAX_TRIES = 6;

    //! The phone has been heard from since the app opened.
    var linked as Boolean = false;
    //! FreeFit on the phone speaks a newer version of the message than this app.
    var outdated as Boolean = false;

    private var _model as TimerModel;
    private var _clock as Countdown;
    private var _retry as Timer.Timer;
    private var _tries as Number = 0;

    function initialize(model as TimerModel, clock as Countdown) {
        _model = model;
        _clock = clock;
        _retry = new Timer.Timer();
    }

    (:live)
    function start() as Void {
        // Also hands over, at once, whatever arrived while the app was closed.
        Communications.registerForPhoneAppMessages(method(:onMessage));
        hello();
    }

    (:live)
    function stop() as Void {
        _retry.stop();
        Communications.registerForPhoneAppMessages(null);
    }

    function onMessage(message as Communications.PhoneAppMessage) as Void {
        receive(message.data);
    }

    private function receive(data as Object?) as Void {
        linked = true;
        _retry.stop();
        var change = _model.accept(data, Time.now().value(), System.getTimer());
        outdated = change == TimerModel.CHANGE_TOO_NEW;
        _clock.changed();
    }

    //! Until the phone answers: it may be out of reach, or FreeFit not open on it.
    function hello() as Void {
        if (linked) {
            return;
        }
        _tries++;
        Communications.transmit({ "hello" => TimerModel.PROTOCOL }, null, new Quiet());
        if (_tries < MAX_TRIES) {
            _retry.start(method(:hello), RETRY_MS, false);
        }
    }

    // ------------------------------------------------------------------ screenshots

    (:demo)
    private var _demo as Number = 0;

    (:demo)
    function start() as Void {
        onDemo();
        _retry.start(method(:onDemo), 12000, true);
    }

    (:demo)
    function stop() as Void {
        _retry.stop();
    }

    //! One canned state after another, twelve seconds each.
    (:demo)
    function onDemo() as Void {
        var now = Time.now().value();
        var messages = [
            { "v" => 1, "at" => now - 78, "ms" => 0, "name" => "", "done" => "Next exercise", "steps" => [[180, 0, 1, "Rest"]] },
            { "v" => 1, "at" => now - 1, "ms" => 0, "name" => "", "done" => "Next exercise", "steps" => [[5, 0, 1, "Rest"]] },
            { "v" => 1, "at" => now - 62, "ms" => 0, "name" => "Bear Crawl", "done" => "Bear Crawl done",
              "steps" => [[40, 1, 1, "Work 1/8"], [20, 2, 1, "Rest 1/8"], [40, 1, 1, "Work 2/8"]] },
            { "v" => 1, "stop" => 1 },
        ];
        linked = true;
        _model.accept(messages[_demo % messages.size()], now, System.getTimer());
        _demo++;
        _clock.changed();
    }
}

//! Nothing to do either way: an unanswered hello is simply said again.
class Quiet extends Communications.ConnectionListener {
    function initialize() {
        ConnectionListener.initialize();
    }

    function onComplete() as Void {
    }

    function onError() as Void {
    }
}
