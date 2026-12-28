import Toybox.Attention;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Drives the model: wakes up as each second turns, redraws, and buzzes at the end of a step.
class Countdown {
    //! With nothing to count, only the time of day on screen needs refreshing.
    private const IDLE_MS = 5000;
    //! Just past the second, so the number on screen has really changed.
    private const MARGIN_MS = 30;
    //! How long the screen stays lit after a timer ends.
    private const LIT_MS = 4000;

    //! Told when a timer runs out, before the next one is scheduled.
    var session as Session?;

    private var _model as TimerModel;
    private var _timer as Timer.Timer;
    private var _dark as Timer.Timer;

    function initialize(model as TimerModel) {
        _model = model;
        _timer = new Timer.Timer();
        _dark = new Timer.Timer();
    }

    function start() as Void {
        schedule();
    }

    function stop() as Void {
        _timer.stop();
        _dark.stop();
    }

    //! The model changed under us (a timer started or was stopped on the phone).
    function changed() as Void {
        schedule();
        WatchUi.requestUpdate();
    }

    function onTick() as Void {
        var event = _model.advance(System.getTimer());
        if (event == TimerModel.EVENT_FINISHED) {
            buzz([[100, 500], [0, 200], [100, 500], [0, 200], [100, 800]]);
            light();
            if (session != null) {
                (session as Session).timerFinished();
            }
        } else if (event == TimerModel.EVENT_STEP) {
            buzz([[100, 400], [0, 150], [100, 400]]);
        }
        schedule();
        WatchUi.requestUpdate();
    }

    //! The short buzz that says a press was taken.
    function confirm() as Void {
        buzz([[60, 120]]);
    }

    private function schedule() as Void {
        var wait = IDLE_MS;
        if (_model.phase == TimerModel.PHASE_RUNNING) {
            wait = _model.leftMs(System.getTimer()) % 1000 + MARGIN_MS;
            // The shortest wait a watch accepts is 50 ms.
            if (wait < 50) {
                wait = 50;
            }
        }
        _timer.stop();
        _timer.start(method(:onTick), wait, false);
    }

    private function buzz(pattern as Array<Array<Number> >) as Void {
        if (!(Attention has :vibrate)) {
            return;
        }
        var profile = [] as Array<Attention.VibeProfile>;
        for (var i = 0; i < pattern.size(); i++) {
            profile.add(new Attention.VibeProfile(pattern[i][0], pattern[i][1]));
        }
        Attention.vibrate(profile);
    }

    //! Light the screen so a glance is enough. The watch refuses when it has been lit for long
    //! (to protect the display), and the buzz has done the job then.
    private function light() as Void {
        if (!(Attention has :backlight)) {
            return;
        }
        try {
            Attention.backlight(true);
            _dark.stop();
            _dark.start(method(:onDark), LIT_MS, false);
        } catch (e) {
        }
    }

    function onDark() as Void {
        try {
            Attention.backlight(false);
        } catch (e) {
        }
    }
}
