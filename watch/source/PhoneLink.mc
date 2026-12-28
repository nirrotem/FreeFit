import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Timer;
import Toybox.WatchUi;

//! The connection to FreeFit on the phone, through the Garmin Connect app. On opening, the watch
//! says hello and the phone answers with the workout and the timer that is running, or that none
//! is; after that every change on the phone arrives by itself.
//!
//! What is ticked on the watch goes the other way, and is repeated until a workout comes back
//! with it counted in. A phone that is asleep is not chased for long: when FreeFit opens on it, it
//! asks, and gets whatever it missed.
class PhoneLink {
    //! A little under what Countdown waits at most, or every other wake-up would come just too soon.
    private const RETRY_MS = 4500;
    private const MAX_TRIES = 6;

    //! The phone has been heard from since the app opened.
    var linked as Boolean = false;
    //! FreeFit on the phone speaks a newer version of the messages than this app.
    var outdated as Boolean = false;
    var session as Session?;

    private var _timer as TimerModel;
    private var _workout as WorkoutModel;
    private var _clock as Countdown;
    private var _tries as Number = 0;
    //! Said without an answer yet, and to be said again.
    private var _waiting as Boolean = false;
    private var _saidAt as Number = 0;

    function initialize(timer as TimerModel, workout as WorkoutModel, clock as Countdown) {
        _timer = timer;
        _workout = workout;
        _clock = clock;
    }

    (:live)
    function start() as Void {
        // Also hands over, at once, whatever arrived while the app was closed.
        Communications.registerForPhoneAppMessages(method(:onMessage));
        talk(true);
    }

    (:live)
    function stop() as Void {
        Communications.registerForPhoneAppMessages(null);
    }

    function onMessage(message as Communications.PhoneAppMessage) as Void {
        receive(message.data);
    }

    //! Something was ticked, or taken back.
    function push() as Void {
        talk(!linked);
    }

    private function receive(data as Object?) as Void {
        linked = true;
        if (!(data instanceof Dictionary)) {
            return;
        }
        var message = data as Dictionary;
        var version = message["v"];
        outdated = version instanceof Number && (version as Number) > WorkoutModel.PROTOCOL;
        if (!outdated) {
            if (message["ex"] != null) {
                (session as Session).planArrived(message);
            } else if (message["ask"] != null) {
                // Several can have piled up while the app was closed: one answer does.
                if (System.getTimer() - _saidAt > RETRY_MS) {
                    talk(true);
                }
            } else if (_timer.accept(message, Time.now().value(), System.getTimer()) != TimerModel.CHANGE_NONE) {
                (session as Session).timerArrived();
            }
        }
        // The phone is awake after all.
        if (!_waiting && _workout.pending().size() > 0) {
            talk(false);
        }
        _clock.changed();
    }

    //! Say it now, and again until the phone has answered.
    private function talk(hello as Boolean) as Void {
        _tries = 0;
        say(hello);
    }

    private function say(hello as Boolean) as Void {
        var message = { "v" => WorkoutModel.PROTOCOL, "do" => _workout.pending() } as Dictionary<String, Object>;
        if (hello) {
            message["hello"] = WorkoutModel.PROTOCOL;
        }
        transmit(message);
        _saidAt = System.getTimer();
        _tries++;
        _waiting = _tries < MAX_TRIES;
    }

    //! Every few seconds at least, from Countdown.
    function retry() as Void {
        if (!_waiting || System.getTimer() - _saidAt < RETRY_MS) {
            return;
        }
        _waiting = false;
        if (!linked || _workout.pending().size() > 0) {
            say(!linked);
        }
    }

    (:live)
    private function transmit(message as Dictionary<String, Object>) as Void {
        Communications.transmit(message as Application.PersistableType, null, new Quiet());
    }

    // ------------------------------------------------------------------ screenshots

    //! There is no phone in the simulator.
    (:demo)
    private function transmit(message as Dictionary<String, Object>) as Void {
    }

    (:demo)
    private var _demo as Number = 0;
    (:demo)
    private var _demoClock as Timer.Timer?;

    (:demo)
    function start() as Void {
        onDemo();
        _demoClock = new Timer.Timer();
        (_demoClock as Timer.Timer).start(method(:onDemo), 12000, true);
    }

    (:demo)
    function stop() as Void {
        if (_demoClock != null) {
            (_demoClock as Timer.Timer).stop();
        }
    }

    //! One canned state after another, twelve seconds each; the last one stays, to be clicked on.
    (:demo)
    function onDemo() as Void {
        var now = Time.now().value();
        var step = _demo;
        _demo++;
        if (step == 0) {
            receive(demoPlan(0, -1));
        } else if (step == 1) {
            receive(demoPlan(2, 0));
            receive({ "v" => 1, "at" => now - 78, "ms" => 0, "name" => "", "done" => "Time is up", "rest" => 1, "steps" => [[180, 0, 1, "Rest"]] });
        } else if (step == 2) {
            (session as Session).move(1);
        } else if (step == 3) {
            receive({ "v" => 1, "at" => now - 1, "ms" => 0, "name" => "", "done" => "Time is up", "rest" => 1, "steps" => [[4, 0, 1, "Rest"]] });
        } else if (step == 4) {
            receive({ "v" => 1, "at" => now - 62, "ms" => 0, "name" => "Bear Crawl", "done" => "Bear Crawl done",
                "steps" => [[40, 1, 1, "Work 1/8"], [20, 2, 1, "Rest 1/8"], [40, 1, 1, "Work 2/8"]] });
        } else if (step == 5) {
            receive({ "v" => 1, "stop" => 1, "at" => now });
            receive(demoPlan(4, 0));
        }
    }

    (:demo)
    private function demoPlan(done as Number, last as Number) as Dictionary {
        var bench = [] as Array;
        for (var i = 0; i < 4; i++) {
            bench.add([11 + i, i < done ? 1 : 0, i < 2 ? "82.5 kg × 8" : "80 kg × 10", 0]);
        }
        return { "v" => 2, "day" => 20261228, "ack" => 0, "last" => last, "ex" => [
            ["Bench Press", 0, 180, 90, 120, bench],
            ["Single-Arm Dumbbell Overhead Extension", 0, 90, 90, 90, [[21, 0, "22.5 kg × 12", 0], [22, 0, "22.5 kg × 12", 0]]],
            ["Plank", 0, 60, 90, 60, [[31, 0, "0:45", 45], [32, 0, "0:45", 45]]],
        ] };
    }
}

//! Nothing to do either way: what goes unanswered is simply said again.
class Quiet extends Communications.ConnectionListener {
    function initialize() {
        ConnectionListener.initialize();
    }

    function onComplete() as Void {
    }

    function onError() as Void {
    }
}
